import { applyIcons } from "../vendor/lucide/icons.js";
import { decodePayload } from "./clipboardPayload.js";
import { DocumentError, loadEngine, openHwp, watchProgress } from "./hwpDocument.js";
import { createPasswordDialog } from "./passwordDialog.js";
import { safeSvg } from "./safeSvg.js";
import { isWholeFile } from "./wholeFile.js";

const $ = id => document.getElementById(id);
const viewer = $("viewer");
const pages = $("pages");
const TITLE = document.title;
const ZOOMS = [1, 1.4, 2, 2.8]; // relative to fitting the page to the screen

applyIcons();
const askPassword = createPasswordDialog();

let current = null;
let observer = null;
let zoom = 0;
let opening = false;

// ---------- messages ----------
let toastTimer = 0;
// On the start screen a message stays in the card; over a document it is a toast.
function say(text) {
  $("message").textContent = current ? "" : text;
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
async function open(bytes, name) {
  if (opening) return;
  opening = true;
  say("");
  $("manualPaste").hidden = true;
  $("manualText").value = "";
  setBusy("뷰어를 준비하는 중… (처음 한 번 약 10MB)");
  try {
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
  } finally {
    setBusy("");
    opening = false;
  }
}

async function openFile(file) {
  if (file) await open(new Uint8Array(await file.arrayBuffer()), file.name);
}

async function openText(text) {
  if (!text.trim()) return say("복사된 문서가 없습니다. 공유 메뉴에서 단축어를 먼저 실행해 주세요.");
  const payload = decodePayload(text);
  if (!payload) return say("복사된 내용이 한글 문서가 아니거나 일부가 잘렸습니다. 단축어를 다시 실행하거나 파일에서 선택해 주세요.");
  await openPayload(payload);
}

async function openPayload(payload) {
  const fallback = payload.bytes[0] === 0x50 ? "문서.hwpx" : "문서.hwp"; // HWPX is a ZIP ("PK")
  await open(payload.bytes, payload.name || fallback);
}

// ---------- showing ----------
function show(next) {
  current?.destroy();
  current = next;
  $("docName").textContent = document.title = next.name;
  for (const id of ["docChip", "openBtn", "viewerTools"]) $(id).hidden = false;
  $("empty").hidden = true;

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
  for (const id of ["docChip", "openBtn", "viewerTools"]) $(id).hidden = true;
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

// Optional automatic opening: the shortcut puts the document in the address as
// #d=<Base64>&end (or a closing ".") and nothing has to be tapped. The part after
// # is not sent to the server, but it can stay in the browsing history, so it is
// wiped at once. The end mark shows that the address was not cut off on the way.
// iOS may drop a closing "." itself, so without a mark the document is still
// opened when its own structure proves it complete.
function openAddress() {
  if (!location.hash.startsWith("#d=")) return;
  const arrived = location.hash.slice(3);
  history.replaceState(null, "", location.pathname);
  if (opening) return say("다른 문서를 여는 중입니다. 끝난 뒤 다시 시도해 주세요.");
  let text = arrived;
  try { text = decodeURIComponent(arrived); } catch { /* cut inside a %XX, or not a document: reported below */ }
  text = text.trim();
  const body = text.replace(/(\.|&end)$/, "");
  const marked = body !== text;
  const payload = decodePayload(body);
  if (payload && (marked || isWholeFile(payload.bytes))) return openPayload(payload);
  if (current) closeDocument(); // so the buttons named in the message are on screen
  const count = `${arrived.length.toLocaleString("ko-KR")}자 도착, 마지막 글자: ${kindOf(arrived.at(-1))}`;
  say(marked
    ? `주소에 담긴 내용이 한글 문서가 아닙니다(${count}). 단축어의 텍스트 동작을 확인하거나 ‘파일에서 선택’으로 열어 주세요.`
    : `주소가 중간에 잘렸습니다(${count}). ‘복사된 문서 열기’를 누르거나 ‘파일에서 선택’으로 열어 주세요.`);
}
// Describes a character without showing what the document contains.
function kindOf(char = "") {
  if (/[A-Za-z]/.test(char)) return "영문";
  if (/[0-9]/.test(char)) return "숫자";
  return /[+/=%.&]/.test(char) ? `기호 ${char}` : char ? "그 밖의 문자" : "없음";
}
addEventListener("hashchange", openAddress);
openAddress();

loadEngine().catch(error => console.warn("engine", error)); // start early; opening retries
navigator.serviceWorker?.register("sw.js").catch(error => console.warn("sw", error));
