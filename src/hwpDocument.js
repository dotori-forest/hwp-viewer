// Loads the rhwp engine (Rust + WebAssembly) and opens HWP/HWPX documents.
// Protected files call askPassword({ name, retry }) -> Promise<string | null>.
export class DocumentError extends Error {}

// Bytes of vendor/rhwp/rhwp_bg.wasm before compression, for the progress bar.
const WASM_SIZE = 23110262;

// rhwp measures text through this hook to place every line, so it must exist
// before the engine starts.
const ctx = document.createElement("canvas").getContext("2d");
let lastFont = "";
globalThis.measureTextWidth = (font, text) => {
  if (font !== lastFont) { ctx.font = font; lastFont = font; }
  return ctx.measureText(text).width;
};

const ENGINE = "../vendor/rhwp/rhwp.js";
let engine = null;
let crashes = 0;
let progress = 0;
let onProgress = () => {};
const setProgress = value => { progress = value; onProgress(value); };

// Downloads 9MB, so only when a document needs it. A failed attempt can be retried.
export function loadEngine() {
  engine ??= (async () => {
    const [rhwp, response] = await Promise.all([
      import(crashes ? `${ENGINE}#${crashes}` : ENGINE), // another address is another instance
      fetch(new URL("../vendor/rhwp/rhwp_bg.wasm", import.meta.url)),
    ]);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    let received = 0;
    const counted = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        setProgress(Math.min(1, received / WASM_SIZE));
        controller.enqueue(chunk);
      },
    }));
    // Line breaks depend on glyph widths, so the bundled font has to be ready too.
    const fonts = [400, 700].map(weight => document.fonts.load(`${weight} 16px "Nanum Myeongjo"`, "가"));
    await rhwp.default({ module_or_path: new Response(counted, { headers: { "content-type": "application/wasm" } }) });
    await Promise.allSettled(fonts);
    // Kept on the device only once it was needed, so a later visit works offline.
    navigator.serviceWorker?.ready.then(({ active }) => active.postMessage("keep-engine"));
    return rhwp;
  })().catch(error => {
    engine = null;
    throw error;
  });
  return engine;
}

// A crash inside the engine can leave it in a state in which nothing works any more, not
// even letting go of a document. The next document then gets a new one.
function guarded(rhwp, run) {
  try {
    return run();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError || /unsafe aliasing|take ownership/.test(messageOf(error))) retire(rhwp);
    throw error;
  }
}

function retire(rhwp) {
  const was = engine;
  was?.then(loaded => {
    if (loaded !== rhwp || engine !== was) return;
    engine = null;
    crashes++;
  });
}

// The document goes in any case; a crashed engine only cannot say so.
function release(rhwp, doc) {
  try { guarded(rhwp, () => doc.free()); } catch (error) { console.warn("free", error); }
}

export function watchProgress(callback) {
  onProgress = callback;
  callback(progress);
}

// A complete ZIP (HWPX) ends with an "end of central directory" record, within
// its last 64KB. Without one the file was cut off on the way here.
function isCutOffZip(bytes) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) return false;
  }
  return true;
}

const DAMAGED = "문서가 손상되었거나 중간에 잘렸습니다. 단축어로 열었다면 문서를 ‘파일에 저장’한 뒤 ‘파일에서 선택’으로 열어 주세요.";

const messageOf = error => String(error?.message ?? error);

export async function openHwp(bytes, name, askPassword) {
  let rhwp;
  try {
    rhwp = await loadEngine();
  } catch (error) {
    throw new DocumentError("한글 문서 엔진을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요. iOS 16.4 이상이 필요합니다.", { cause: error });
  }
  let doc;
  try {
    doc = guarded(rhwp, () => new rhwp.HwpDocument(bytes));
  } catch (error) {
    const text = messageOf(error);
    if (isCutOffZip(bytes)) throw new DocumentError(DAMAGED, { cause: error });
    if (text.includes("UNSUPPORTED_FILE_FORMAT")) {
      throw new DocumentError("한글 문서가 아닙니다. HWP 또는 HWPX 파일을 열어 주세요.", { cause: error });
    }
    if (!/암호|비밀번호|password|encrypt/i.test(text)) {
      throw new DocumentError(`${DAMAGED} 그래도 안 되면 지원하지 않는 형식일 수 있습니다.`, { cause: error });
    }
    doc = await openWithPassword(rhwp, bytes, name, askPassword);
    if (!doc) return null;
  }
  try {
    const pageCount = guarded(rhwp, () => doc.pageCount());
    if (!pageCount) throw new Error("no pages");
    const sizes = Array.from({ length: pageCount }, (_, i) => {
      const { width, height, pageNumber, bodyLeft, bodyRight, headerArea, footerArea } = JSON.parse(guarded(rhwp, () => doc.getPageInfo(i)));
      return { width, height, pageNumber, frame: textFrame(width, height, bodyLeft, bodyRight, headerArea, footerArea) };
    });
    return {
      name,
      pageCount,
      pageSize: i => sizes[i],
      numbers: sizes.map(({ pageNumber }, i) => pageNumber || i + 1), // as printed
      renderSvg: i => guarded(rhwp, () => doc.renderPageSvg(i)),
      destroy: () => release(rhwp, doc),
    };
  } catch (error) {
    release(rhwp, doc);
    throw new DocumentError("한글 문서의 쪽을 그릴 수 없습니다.", { cause: error });
  }
}

// The part of a page inside its margins, a little wider so that frames around the text
// stay whole: [x, y, width, height]. The whole page when the margins make no sense.
const EDGE = 12;
function textFrame(width, height, left, right, header, footer) {
  const x = Math.max(0, left - EDGE);
  const y = Math.max(0, header?.y - EDGE);
  const w = Math.min(width, right + EDGE) - x;
  const h = Math.min(height, footer?.y + footer?.height + EDGE) - y;
  return w > width * .3 && h > height * .3 ? [x, y, w, h] : [0, 0, width, height];
}

// Resolves to null when the user cancels.
async function openWithPassword(rhwp, bytes, name, askPassword) {
  for (let retry = false; ; retry = true) {
    const password = await askPassword({ name, retry });
    if (password === null) return null;
    try {
      return guarded(rhwp, () => rhwp.HwpDocument.openWithPassword(bytes, password));
    } catch (error) {
      if (!messageOf(error).includes("비밀번호가 일치하지 않")) {
        throw new DocumentError("암호가 걸린 한글 문서를 열 수 없습니다. 지원하지 않는 암호화 방식일 수 있습니다.", { cause: error });
      }
    }
  }
}
