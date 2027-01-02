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
let source = null; // { bytes, name } while the other look is offered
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
// page is where the other look was left.
async function open(bytes, name, asOriginal = false, page = 0) {
  if (opening) return;
  opening = true;
  say("");
  offerOther(null);
  $("manualPaste").hidden = true;
  $("manualText").value = "";
  try {
    if (!asOriginal && jhwp.canOpen(bytes) && await openReading(bytes, name, page)) return;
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
    if (next) {
      show(next, page);
      if (jhwp.canOpen(bytes) && asOriginal) offerOther({ bytes, name });
    }
  } catch (error) {
    if (!(error instanceof DocumentError)) console.error(error);
    say(error instanceof DocumentError ? error.message : "문서를 여는 중 문제가 생겼습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    if (asOriginal) offerOther({ bytes, name });
  } finally {
    setBusy("");
    opening = false;
  }
}

// jhwp opens the document for reading; the original look is one tap away. False when
// jhwp leaves the document to the other engine, as one with a password.
async function openReading(bytes, name, page) {
  setBusy("문서를 여는 중…");
  await new Promise(resolve => setTimeout(resolve, 50));
  try {
    const { element, pages: sheets, numbers, missing, serif, destroy } = await jhwp.open(bytes, { scroller: viewer });
    closeDocument();
    current = { name, destroy, reading: true, sheets, numbers, serif };
    $("readingBody").replaceChildren(element);
    // What this view only marks is worth seeing in the original look first.
    const count = [["수식", missing.equation], ["차트", missing.chart]].filter(([, n]) => n).map(([what, n]) => `${what} ${n}개`).join(", ");
    $("readingNotice").hidden = !count;
    $("readingNoticeText").textContent = `이 문서의 ${count}는 이 화면에서 볼 수 없습니다.`;
    $("reading").hidden = false;
    showBar();
    needSerif();
    viewer.scrollTo(0, 0);
    if (page) goTo(page);
    updatePageLabel();
  } catch (error) {
    if (error.handOff) return false;
    if (!(error instanceof jhwp.JhwpError)) console.error(error);
    if (current) closeDocument(); // so the message and its button are on screen
    say(`${error instanceof jhwp.JhwpError ? error.message : "문서를 읽는 중 문제가 생겼습니다."} ‘원본 모양으로 보기’로 열 수 있습니다.`);
  }
  offerOther({ bytes, name });
  return true;
}

// ---------- serif letters ----------
// Phones have no serif Hangul. The first document that wants it downloads the font of the
// original look (1.1MB, always whole, so nothing tells which letters a document has). The
// text can be read meanwhile. The button is only for trying again after a failure.
const SERIF = "Nanum Myeongjo";
const SERIF_FILES = { 400: "fonts/nanum-myeongjo.woff2", 700: "fonts/nanum-myeongjo-bold.woff2" };
let serifState = ""; // "loading" or "ready"

// A font that is there gives Latin letters other widths than the fallback has.
function installed(font) {
  const pen = document.createElement("canvas").getContext("2d");
  const width = family => { pen.font = `40px ${family}`; return pen.measureText("mil0123WQ").width; };
  return width(`"${font}", monospace`) !== width("monospace");
}

async function needSerif() {
  if (!current.serif || serifState || ["AppleMyungjo", "Noto Serif KR"].some(installed)) return;
  serifState = "loading";
  $("fontBtn").hidden = true;
  try {
    // New faces each time: one from the style sheet stays failed once it has failed.
    const faces = await Promise.all(Object.entries(SERIF_FILES).map(([weight, file]) => new FontFace(SERIF, `url("${file}") format("woff2")`, { weight }).load()));
    for (const face of faces) document.fonts.add(face);
    keepPlace(() => $("reading").classList.add("with-serif"));
    serifState = "ready";
    navigator.serviceWorker?.ready.then(({ active }) => active.postMessage("keep-fonts"));
  } catch {
    serifState = "";
    $("fontBtn").hidden = !(current?.reading && current.serif);
  }
}

// Other letters have other heights; what is at the top of the screen stays there.
function keepPlace(change) {
  const box = viewer.getBoundingClientRect();
  const top = current?.reading && viewer.scrollTop > 0
    ? document.elementFromPoint(box.left + box.width / 2, box.top + 4)?.closest("#readingBody *") : null;
  const before = top?.getBoundingClientRect().top;
  change();
  if (top) viewer.scrollTop += top.getBoundingClientRect().top - before;
}

function offerOther(next) {
  source = next;
  $("originalBtn").hidden = !next || !current?.reading;
  $("readingBtn").hidden = !next || !current || !!current.reading;
  $("tryOriginalBtn").hidden = !next || !!current;
}

function switchTo(original) {
  const page = current?.numbers ? pageInView() : 0;
  open(source.bytes, source.name, original, page);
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
  for (const id of ["docChip", "openBtn", "viewerTools"]) $(id).hidden = false;
  for (const id of ["zoomOut", "zoomLabel", "zoomIn"]) $(id).hidden = !!current.reading;
  $("fontBtn").hidden = true;
  $("empty").hidden = true;
}

function show(next, page = 0) {
  closeDocument();
  current = next;
  showBar();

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
  current.sheets = [...pages.children];
  viewer.scrollTo(0, 0);
  if (page) goTo(page);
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
  offerOther(null);
  for (const id of ["docChip", "openBtn", "viewerTools", "reading"]) $(id).hidden = true;
  $("empty").hidden = false;
  document.title = TITLE;
  say("");
}

// ---------- pages ----------
function pageInView() {
  const list = current.sheets;
  const box = viewer.getBoundingClientRect();
  const middle = box.top + box.height / 2;
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid].getBoundingClientRect().bottom < middle) low = mid + 1;
    else high = mid;
  }
  // A sheet can stand for several pages: as far down as it is read.
  const sheet = list[low];
  const last = list.lastIndexOf(sheet);
  const { top, height } = sheet.getBoundingClientRect();
  return low + Math.min(last - low, Math.max(0, Math.floor((middle - top) / height * (last - low + 1))));
}

function updatePageLabel() {
  if (!current?.sheets.length) return;
  const { numbers, sheets } = current;
  $("pageLabel").hidden = !numbers;
  if (!numbers) return;
  const page = pageInView();
  // The number printed on the page, which a table of contents refers to, if it differs.
  const text = `${numbers[page] === page + 1 ? "" : `${numbers[page]}쪽 · `}${page + 1} / ${sheets.length}`;
  if ($("pageLabel").textContent !== text) $("pageLabel").textContent = text;
  $("pageLabel").setAttribute("aria-label", `현재 ${text}, 쪽 이동`);
}

function goTo(page) {
  const list = current.sheets;
  const index = Math.min(page, list.length - 1);
  const sheet = list[index];
  const first = list.indexOf(sheet);
  const { top, height } = sheet.getBoundingClientRect();
  const part = (index - first) / (list.lastIndexOf(sheet) - first + 1); // inside a sheet for several pages
  viewer.scrollTo(0, viewer.scrollTop + top - viewer.getBoundingClientRect().top + height * part - 8);
}

// Printed numbers can repeat, as in a cover that is counted on its own: the one in the
// longest run is meant.
function findPage(number) {
  const { numbers } = current;
  let best = -1, longest = 0;
  for (let from = 0, i = 1; i <= numbers.length; i++) {
    if (i < numbers.length && numbers[i] === numbers[i - 1] + 1) continue;
    const at = from + number - numbers[from];
    if (at >= from && at < i && i - from > longest) [best, longest] = [at, i - from];
    from = i;
  }
  return best;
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
for (const id of ["originalBtn", "tryOriginalBtn", "noticeBtn"]) $(id).addEventListener("click", () => switchTo(true));
$("fontBtn").addEventListener("click", needSerif);
$("readingBtn").addEventListener("click", () => switchTo(false));
$("pageLabel").addEventListener("click", () => {
  const { numbers } = current;
  const printed = numbers.some((n, i) => n !== i + 1);
  $("pageHint").textContent = printed ? "문서에 인쇄된 쪽 번호를 입력하세요." : `1부터 ${numbers.length}까지 입력하세요.`;
  $("pageInput").value = "";
  $("pageError").hidden = true;
  $("pageDialog").showModal();
});
$("pageCancel").addEventListener("click", () => $("pageDialog").close());
$("pageForm").addEventListener("submit", event => {
  const page = findPage(Number.parseInt($("pageInput").value, 10));
  if (page < 0) {
    event.preventDefault();
    $("pageError").hidden = false;
    return;
  }
  $("pageDialog").close();
  goTo(page);
});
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
