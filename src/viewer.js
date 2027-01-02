import { applyIcons } from "../vendor/lucide/icons.js";
import { decodePayload } from "./clipboardPayload.js";
import { DocumentError, loadEngine, openHwp, watchProgress } from "./hwpDocument.js";
import * as jhwp from "./jhwp/index.js";
import { findPlaces } from "./memoPlaces.js";
import { createPasswordDialog } from "./passwordDialog.js";
import { safeSvg } from "./safeSvg.js";

const $ = id => document.getElementById(id);
const viewer = $("viewer");
const pages = $("pages");
const TITLE = document.title;
// Relative to fitting the text to the screen, its margins cut off. The first shows all of the page.
const ZOOMS = [{ scale: 1, whole: true }, { scale: 1 }, { scale: 1.4 }, { scale: 2 }, { scale: 2.8 }];
const FIT = 1;
const CLOSE = 3; // where a double tap leads

applyIcons();
const askPassword = createPasswordDialog();

let current = null;
let source = null; // { bytes, name } while the other look is offered
let observer = null;
let zoom = FIT;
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
// A document opens as Hangul lays it out. forReading asks for the view with large letters;
// page is where the other one was left. What was open stays until the new one is there.
async function open(bytes, name, forReading = false, page = 0) {
  if (opening) return;
  opening = true;
  say("");
  $("manualPaste").hidden = true;
  $("manualText").value = "";
  let readable = jhwp.canOpen(bytes);
  try {
    if (forReading) {
      const error = await openReading(bytes, name, page);
      if (error) say(`크게 읽기로 열지 못했습니다. ${error instanceof jhwp.JhwpError ? error.message : ""}`.trim());
      return;
    }
    setBusy("뷰어를 준비하는 중… (처음 한 번 약 10MB)");
    await loadEngine().catch(() => {}); // openHwp reports the failure
    setBusy("문서를 여는 중…");
    await new Promise(resolve => setTimeout(resolve, 50)); // let the card paint before the parser blocks
    const next = await openHwp(bytes, name, async request => {
      readable = false; // behind a password only the engine reads it
      setBusy("");
      const password = await askPassword(request);
      if (password !== null) {
        setBusy("문서를 여는 중…");
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return password;
    });
    if (!next) return;
    show(next, page);
    if (readable) {
      offerOther({ bytes, name });
      attachMemos(bytes, next);
    }
  } catch (error) {
    // Without the engine, as on a first visit offline, the text can still be read.
    if (readable && !await openReading(bytes, name, page)) return say("원본 모양으로 열지 못해 크게 읽기로 열었습니다.");
    if (!(error instanceof DocumentError)) console.error(error);
    say(error instanceof DocumentError ? error.message : "문서를 여는 중 문제가 생겼습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
  } finally {
    setBusy("");
    opening = false;
  }
}

// jhwp opens the document for reading. Resolves to the error if it cannot, and then
// leaves the screen as it was.
async function openReading(bytes, name, page) {
  setBusy("문서를 여는 중…");
  await new Promise(resolve => setTimeout(resolve, 50));
  let opened;
  try {
    opened = await jhwp.open(bytes, { scroller: viewer });
  } catch (error) {
    if (!(error instanceof jhwp.JhwpError)) console.error(error);
    return error;
  }
  const { element, pages: sheets, numbers, missing, serif, destroy } = opened;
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
  offerOther({ bytes, name });
  return null;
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
}

function switchTo(forReading) {
  const page = current?.numbers ? pageInView() : 0;
  open(source.bytes, source.name, forReading, page);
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

  const sheets = Array.from({ length: next.pageCount }, (_, i) => {
    const page = document.createElement("section");
    page.className = "page";
    page.dataset.index = i;
    page.setAttribute("aria-label", `${i + 1}쪽`);
    return page;
  });
  pages.replaceChildren(...sheets);
  current.sheets = sheets;
  zoom = FIT;
  sheets.forEach(sizePage);
  setZoom(FIT);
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
  for (const page of sheets) observer.observe(page);
}

// The part of the page shown at this zoom.
function frameOf(page) {
  const { width, height, frame } = current.pageSize(Number(page.dataset.index));
  return ZOOMS[zoom].whole ? [0, 0, width, height] : frame;
}

function sizePage(page) {
  const [, , width, height] = frameOf(page);
  page.style.aspectRatio = `${width} / ${height}`;
  page.style.setProperty("--page-width", width);
  const svg = page.querySelector("svg");
  if (svg) svg.setAttribute("viewBox", (ZOOMS[zoom].whole ? frameOf(page) : holding(svg, page)).join(" "));
}

// The frame, larger where something stands in the margins: nothing may be cut off. The
// room on the screen stays the same, so what is below does not move.
function holding(svg, page) {
  const { width, height } = current.pageSize(Number(page.dataset.index));
  const [x, y, w, h] = frameOf(page);
  let [left, top, right, bottom] = [x, y, x + w, y + h];
  const toPage = svg.getScreenCTM()?.inverse();
  if (!toPage) return [x, y, w, h];
  for (const el of svg.querySelectorAll("text, image, path, line, rect, ellipse, polygon, polyline")) {
    if (el.closest("defs, clipPath, pattern, marker") || /^(none|#fff(fff)?|white)$/i.test(el.getAttribute("fill") ?? "") && !el.getAttribute("stroke")) continue;
    const { x: bx, y: by, width: bw, height: bh } = el.getBBox();
    if (!bw && !bh) continue;
    const m = toPage.multiply(el.getScreenCTM());
    const xs = [bx, bx + bw].flatMap(a => [by, by + bh].map(b => m.a * a + m.c * b + m.e));
    const ys = [bx, bx + bw].flatMap(a => [by, by + bh].map(b => m.b * a + m.d * b + m.f));
    left = Math.min(left, ...xs); right = Math.max(right, ...xs);
    top = Math.min(top, ...ys); bottom = Math.max(bottom, ...ys);
  }
  const air = 4; // so that a line on the edge is seen to be one
  if (left < x) left = Math.max(0, left - air);
  if (top < y) top = Math.max(0, top - air);
  if (right > x + w) right = Math.min(width, right + air);
  if (bottom > y + h) bottom = Math.min(height, bottom + air);
  [left, top, right, bottom] = [Math.max(0, left), Math.max(0, top), Math.min(width, right), Math.min(height, bottom)];
  return [left, top, right - left, bottom - top];
}

function drawPage(page) {
  const index = Number(page.dataset.index);
  try {
    page.replaceChildren(safeSvg(current.renderSvg(index), `p${index}-`));
    sizePage(page);
  } catch (error) {
    console.error(error);
    const note = document.createElement("p");
    note.className = "page-error";
    note.textContent = "이 쪽은 표시하지 못했습니다.";
    page.replaceChildren(note);
  }
}

function closeDocument() {
  const last = current;
  current = null; // whatever happens below, the next document can be opened
  observer?.disconnect();
  pages.replaceChildren();
  last?.destroy();
  $("readingBody").replaceChildren();
  offerOther(null);
  for (const id of ["docChip", "openBtn", "viewerTools", "reading"]) $(id).hidden = true;
  $("empty").hidden = false;
  document.title = TITLE;
  say("");
}

// ---------- memos ----------
// rhwp draws no memos itself. They are added under its pages once the document is on the
// screen, a few at a time; what is being read stays where it is.
const SLICE = 12; // ms of work before the screen gets a turn
const BATCH = 400; // ms between additions
const pause = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

async function attachMemos(bytes, doc) {
  const open = () => current === doc;
  try {
    await pause(50);
    if (!open()) return;
    const found = await jhwp.memos(bytes);
    if (!found || !open()) return;
    const places = findPlaces(found, doc.pageCount, i => {
      try { return new DOMParser().parseFromString(doc.renderSvg(i), "image/svg+xml").documentElement.textContent; } catch { return ""; }
    });
    const lists = new Map();
    let ready = [];
    let added = 0;
    for (let done = false; !done;) {
      await pause();
      if (!open()) return;
      for (const end = performance.now() + SLICE; !done && performance.now() < end;) {
        const step = places.next();
        done = !!step.done;
        if (step.value) ready.push(step.value);
      }
      if (!ready.length || (!done && performance.now() - added < BATCH)) continue;
      // Moving the page under a finger or while it glides would stop it.
      while (open() && moving() && ready.some(([, page]) => page !== null && page < pageAt(viewer.getBoundingClientRect().top))) await pause(100);
      if (!open()) return;
      addMemos(ready, lists);
      ready = [];
      added = performance.now();
    }
  } catch (error) {
    if (!open()) return;
    if (error.handOff) offerOther(null); // only the engine reads it
    else console.warn("memos", error);
  }
}

// lists holds what stands under each page so far, and under null the memos without one.
function addMemos(ready, lists) {
  const anchor = current.sheets[pageAt(viewer.getBoundingClientRect().top)];
  const was = anchor.getBoundingClientRect().top;
  for (const [{ element }, page] of ready) {
    if (!lists.has(page)) {
      const list = document.createElement("aside");
      list.className = "page-memos";
      if (page === null) {
        const title = document.createElement("h2");
        title.textContent = "쪽을 찾지 못한 메모";
        list.append(title);
        pages.append(list);
      } else current.sheets[page].after(list);
      list.setAttribute("aria-label", page === null ? "쪽을 찾지 못한 메모" : `${page + 1}쪽의 메모`);
      lists.set(page, list);
    }
    lists.get(page).append(element);
  }
  const moved = anchor.getBoundingClientRect().top - was;
  if (moved) viewer.scrollTop += moved;
}

let lastMove = -1000;
let fingers = 0;
const moving = () => fingers > 0 || performance.now() - lastMove < 200;
viewer.addEventListener("scroll", () => { lastMove = performance.now(); }, { passive: true });
for (const type of ["touchstart", "touchend", "touchcancel"]) viewer.addEventListener(type, event => { fingers = event.touches.length; }, { passive: true });

// ---------- pages ----------
function pageInView() {
  const list = current.sheets;
  const box = viewer.getBoundingClientRect();
  const middle = box.top + box.height / 2;
  const low = pageAt(middle);
  // A sheet can stand for several pages: as far down as it is read.
  const sheet = list[low];
  const last = list.lastIndexOf(sheet);
  const { top, height } = sheet.getBoundingClientRect();
  return low + Math.min(last - low, Math.max(0, Math.floor((middle - top) / height * (last - low + 1))));
}

// The first page that reaches down to y on the screen.
function pageAt(y) {
  const list = current.sheets;
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid].getBoundingClientRect().bottom < y) low = mid + 1;
    else high = mid;
  }
  return low;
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

// Keeps the given spot of the screen, or its middle, on the same place of the page.
function setZoom(level, spot) {
  const box = viewer.getBoundingClientRect();
  const { x, y } = spot ?? { x: box.left + viewer.clientWidth / 2, y: box.top + viewer.clientHeight / 2 };
  const page = current.sheets[pageAt(y)];
  const place = () => { // of the page on the screen, and of its frame on the page
    const [fx, fy, fw, fh] = frameOf(page);
    return { box: page.getBoundingClientRect(), fx, fy, fw, fh };
  };
  const was = place();
  const [px, py] = [was.fx + (x - was.box.left) / was.box.width * was.fw, was.fy + (y - was.box.top) / was.box.height * was.fh];
  const reframe = !!ZOOMS[zoom].whole !== !!ZOOMS[level].whole;
  zoom = level;
  const { scale, whole } = ZOOMS[zoom];
  pages.style.width = `${scale * 100}%`;
  pages.style.setProperty("--zoom", scale);
  if (reframe) current.sheets.forEach(sizePage);
  const now = place();
  viewer.scrollBy(now.box.left + (px - now.fx) / now.fw * now.box.width - x, now.box.top + (py - now.fy) / now.fh * now.box.height - y);
  $("zoomLabel").textContent = whole ? "쪽 전체" : `${Math.round(scale * 100)}%`;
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
for (const id of ["originalBtn", "noticeBtn"]) $(id).addEventListener("click", () => switchTo(false));
$("fontBtn").addEventListener("click", needSerif);
$("readingBtn").addEventListener("click", () => switchTo(true));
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
// A double tap comes closer to that spot, another goes back.
const comeCloser = ({ target, clientX: x, clientY: y }) => { if (target.closest(".page")) setZoom(zoom === FIT || zoom === 0 ? CLOSE : FIT, { x, y }); };
let down = null, tapped = null;
pages.addEventListener("pointerdown", event => { down = event.isPrimary ? event : null; if (!down) tapped = null; });
pages.addEventListener("pointerup", event => {
  if (event.pointerType === "mouse") return;
  const near = (a, b, far) => a && Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) < far;
  if (!near(down, event, 10) || event.timeStamp - down.timeStamp > 300) { tapped = null; return; }
  if (near(tapped, event, 40) && event.timeStamp - tapped.timeStamp < 350) { tapped = null; comeCloser(event); } else tapped = event;
});
pages.addEventListener("dblclick", event => { if (event.pointerType !== "touch" && matchMedia("(pointer: fine)").matches) comeCloser(event); });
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
