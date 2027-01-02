// The only entrance to jhwp, a read-only HWP/HWPX engine in plain JavaScript.
// Nothing here may import viewer code: jhwp is meant to move to its own repository.
// The page also needs jhwp.css.
import { hasMemos, readHwpx } from "./hwpx.js";
import { memosOf } from "./memos.js";
import { render } from "./render.js";

export { JhwpError } from "./model.js";

// Formats opened so far; others are left to the caller. Stage 2 adds "hwp".
const READERS = { hwpx: readHwpx };

// "hwpx" (ZIP), "hwp" (5.0, compound file), "hwp3", or null.
export function detectFormat(bytes) {
  const starts = (...list) => list.every((value, i) => bytes[i] === value);
  if (starts(0x50, 0x4b, 3, 4)) return "hwpx";
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return "hwp";
  return String.fromCharCode(...bytes.subarray(0, 17)) === "HWP Document File" ? "hwp3" : null;
}

export const canOpen = bytes => detectFormat(bytes) in READERS;

// File bytes -> the document model in model.js.
export const read = bytes => READERS[detectFormat(bytes)](bytes);

// Resolves to { element, pages, numbers, missing, serif, destroy() }. element is the document as
// flowing HTML, in a sheet for every page; pages holds the sheet of each page (a table
// over several pages shares one) and numbers the printed page numbers, null if unknown;
// missing counts what it only marks, such as { equation: 3 }; serif is true when some text
// wants a serif font, which the page can name in --jhwp-myeongjo. Throws JhwpError
// with a message for the reader; its handOff says to use another engine quietly.
// scroller is the element the page scrolls in, if it is not the window.
export async function open(bytes, { scroller } = {}) {
  return render(await read(bytes), { scroller });
}

// The memos of a document for showing under pages that something else drew. Resolves to
// { page, before, element }[] in reading order: the index of the page if jhwp knows it, or
// its guess, the words the memo stands after, and the memo itself. Throws like open.
export async function memos(bytes) {
  return await hasMemos(bytes) ? memosOf(await read(bytes)) : [];
}
