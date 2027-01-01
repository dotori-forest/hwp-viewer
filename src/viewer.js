import { applyIcons } from "../vendor/lucide/icons.js";
import { decodePayload } from "./clipboardPayload.js";
import { DocumentError, loadEngine, openHwp, watchProgress } from "./hwpDocument.js";
import * as jhwp from "./jhwp/index.js";
import { createPasswordDialog } from "./passwordDialog.js";
import { safeSvg } from "./safeSvg.js";

const $ = id => document.getElementById(id);
const viewer = $("viewer");
const pages = $("pages");
const TITLE = document.title;
const ZOOMS = [1, 1.4, 2, 2.8]; // relative to fitting the page to the screen

applyIcons();
const askPassword = createPasswordDialog();

let current = null;
let source = null; // { bytes, name } while "원본 모양으로 보기" is offered
let observer = null;
let zoom = 0;
let opening = false;

// ---------- messages ----------
let toastTimer = 0;
// On the start screen a message stays in the card; over a document it is a toast.
function say(text, isError = true) {
  $("message").textContent = current ? "" : text;
  $("message").classList.toggle("info", !isError);
  $("toast").textContent = text;
  $("toast").hidden = !current || !text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 6000);
}

function setBusy(text) {
  $("busy").hidden = !text;
  if (text) $("busyText").textContent = text;
}
watchProgress(value => { $("busyBar").style.width = `${Math.round(value * 100)}%`; });

// ---------- opening ----------
async function open(bytes, name, asOriginal = false) {
  if (opening) return;
  opening = true;
  say("");
  offerOriginal(null);
  $("manualPaste").hidden = true;
  $("manualText").value = "";
  try {
    if (!asOriginal && jhwp.canOpen(bytes) && await openReading(bytes, name)) return;
    setBusy("뷰어를 준비하는 중… (처음 한 번 약 10MB)");
    await loadEngine().catch(() => {}); // openHwp reports the failure
    setBusy("문서를 여는 중…");
    await new Promise(resolve => setTimeout(resolve, 50)); // let the card paint before the parser blocks
    const next = await openHwp(bytes, name, async request => {
      setBusy("");
      const password = await askPassword(request);
      if (password !== null) {
        setBusy("문서를 여는 중…");
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return password;
    });
    if (next) show(next);
  } catch (error) {
    if (!(error instanceof DocumentError)) console.error(error);
    say(error instanceof DocumentError ? error.message : "문서를 여는 중 문제가 생겼습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    if (asOriginal) offerOriginal({ bytes, name });
  } finally {
    setBusy("");
    opening = false;
  }
}

// jhwp opens the document for reading; the original look is one tap away. False when
// jhwp leaves the document to the other engine, as one with a password.
async function openReading(bytes, name) {
  setBusy("문서를 여는 중…");
  await new Promise(resolve => setTimeout(resolve, 50));
  try {
    const { element, missing, destroy } = await jhwp.open(bytes, { scroller: viewer });
    closeDocument();
    current = { name, destroy };
    $("readingBody").replaceChildren(element);
    // What this view only marks is worth seeing in the original look first.
    const count = [["수식", missing.equation], ["차트", missing.chart]].filter(([, n]) => n).map(([what, n]) => `${what} ${n}개`).join(", ");
    $("readingNotice").hidden = !count;
    $("readingNoticeText").textContent = `이 문서의 ${count}는 이 화면에서 볼 수 없습니다.`;
    $("reading").hidden = false;
    showBar();
    viewer.scrollTo(0, 0);
  } catch (error) {
    if (error.handOff) return false;
    if (!(error instanceof jhwp.JhwpError)) console.error(error);
    if (current) closeDocument(); // so the message and its button are on screen
    say(`${error instanceof jhwp.JhwpError ? error.message : "문서를 읽는 중 문제가 생겼습니다."} ‘원본 모양으로 보기’로 열 수 있습니다.`);
  }
  offerOriginal({ bytes, name });
  return true;
}

function offerOriginal(next) {
  source = next;
  $("originalBtn").hidden = !next || !current;
  $("tryOriginalBtn").hidden = !next || !!current;
}

async function openFile(file) {
  if (file) await open(new Uint8Array(await file.arrayBuffer()), file.name);
}

async function openText(text) {
  if (!text.trim()) return say("복사된 문서가 없습니다. 공유 메뉴에서 단축어를 먼저 실행해 주세요.");
  const payload = decodePayload(text);
  if (!payload) return say("복사된 내용이 한글 문서가 아니거나 일부가 잘렸습니다. 단축어를 다시 실행하거나 파일에서 선택해 주세요.");
  const fallback = payload.bytes[0] === 0x50 ? "문서.hwpx" : "문서.hwp"; // HWPX is a ZIP ("PK")
  await open(payload.bytes, payload.name || fallback);
}

// ---------- showing ----------
function showBar() {
  $("docName").textContent = document.title = current.name;
  for (const id of ["docChip", "openBtn"]) $(id).hidden = false;
  $("empty").hidden = true;
}

function show(next) {
  closeDocument();
  current = next;
  showBar();
  $("viewerTools").hidden = false;

  pages.replaceChildren(...Array.from({ length: next.pageCount }, (_, i) => {
    const { width, height } = next.pageSize(i);
    const page = document.createElement("section");
    page.className = "page";
    page.dataset.index = i;
    page.setAttribute("aria-label", `${i + 1}쪽`);
    page.style.aspectRatio = `${width} / ${height}`;
    page.style.setProperty("--page-width", width);
    return page;
  }));
  setZoom(0);
  viewer.scrollTo(0, 0);
  updatePageLabel();

  // Only pages near the screen are drawn; the rest are emptied to save memory.
  observer?.disconnect();
  observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) target.replaceChildren();
      else if (!target.firstChild) drawPage(target);
    }
  }, { root: viewer, rootMargin: "100% 0px" });
  for (const page of pages.children) observer.observe(page);
}

function drawPage(page) {
  const index = Number(page.dataset.index);
  try {
    page.replaceChildren(safeSvg(current.renderSvg(index), `p${index}-`));
  } catch (error) {
    console.error(error);
    const note = document.createElement("p");
    note.className = "page-error";
    note.textContent = "이 쪽은 표시하지 못했습니다.";
    page.replaceChildren(note);
  }
}

function closeDocument() {
  observer?.disconnect();
  pages.replaceChildren();
  current?.destroy();
  current = null;
  $("readingBody").replaceChildren();
  offerOriginal(null);
  for (const id of ["docChip", "openBtn", "viewerTools", "reading"]) $(id).hidden = true;
  $("empty").hidden = false;
  document.title = TITLE;
  say("");
}

function updatePageLabel() {
  const list = pages.children;
  if (!list.length) return;
  const box = viewer.getBoundingClientRect();
  const middle = box.top + box.height / 2;
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid].getBoundingClientRect().bottom < middle) low = mid + 1;
    else high = mid;
  }
  $("pageLabel").textContent = `${low + 1} / ${list.length}`;
}

// Keeps the spot in the middle of the screen where it was.
function setZoom(level) {
  const x = (viewer.scrollLeft + viewer.clientWidth / 2) / viewer.scrollWidth;
  const y = (viewer.scrollTop + viewer.clientHeight / 2) / viewer.scrollHeight;
  zoom = level;
  pages.style.width = `${ZOOMS[zoom] * 100}%`;
  pages.style.setProperty("--zoom", ZOOMS[zoom]);
  viewer.scrollTo(x * viewer.scrollWidth - viewer.clientWidth / 2, y * viewer.scrollHeight - viewer.clientHeight / 2);
  $("zoomLabel").textContent = `${Math.round(ZOOMS[zoom] * 100)}%`;
  $("zoomOut").disabled = zoom === 0;
  $("zoomIn").disabled = zoom === ZOOMS.length - 1;
}

// ---------- events ----------
$("pasteBtn").addEventListener("click", async () => {
  let text;
  try {
    text = await navigator.clipboard.readText(); // must run right after the tap
  } catch (error) {
    console.warn("clipboard", error);
    $("manualPaste").hidden = false;
    return say("클립보드를 읽지 못했습니다. 버튼을 다시 누르고 ‘붙여넣기’를 선택하거나, 위 칸에 직접 붙여넣어 주세요.");
  }
  await openText(text);
});
for (const id of ["originalBtn", "tryOriginalBtn", "noticeBtn"]) $(id).addEventListener("click", () => open(source.bytes, source.name, true));
for (const id of ["openBtn", "pickBtn"]) $(id).addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", async event => {
  const [file] = event.target.files;
  await openFile(file);
  event.target.value = "";
});
$("closeDocBtn").addEventListener("click", closeDocument);
$("zoomIn").addEventListener("click", () => setZoom(zoom + 1));
$("zoomOut").addEventListener("click", () => setZoom(zoom - 1));
viewer.addEventListener("scroll", updatePageLabel, { passive: true });
addEventListener("resize", updatePageLabel);

document.addEventListener("paste", event => {
  if (current || event.target === $("password-input")) return;
  event.preventDefault(); // several MB of text would freeze the text box
  const [file] = event.clipboardData.files;
  if (file) openFile(file);
  else openText(event.clipboardData.getData("text/plain"));
});
document.addEventListener("dragover", event => {
  event.preventDefault();
  viewer.classList.add("dragging");
});
document.addEventListener("dragleave", event => {
  if (!event.relatedTarget) viewer.classList.remove("dragging");
});
document.addEventListener("drop", event => {
  event.preventDefault();
  viewer.classList.remove("dragging");
  openFile(event.dataTransfer.files[0]);
});

// A shortcut may still put the document in the address (#d=…), which once opened it
// automatically. An iPhone passed on only 203 characters, and the address can stay
// in the browsing history, so it is wiped and the clipboard is used instead.
function dropAddressPayload() {
  if (!location.hash.startsWith("#d=")) return;
  history.replaceState(null, "", location.pathname);
  if (opening) return;
  if (current) closeDocument(); // so the button named in the message is on screen
  say("‘복사된 문서 열기’를 눌러 주세요. 단축어의 URL 열기에는 뷰어 주소만 넣으면 됩니다.", false);
}
addEventListener("hashchange", dropAddressPayload);
dropAddressPayload();

navigator.serviceWorker?.register("sw.js").catch(error => console.warn("sw", error));
