// The only entrance to jhwp, a read-only HWP/HWPX engine in plain JavaScript.
// Nothing here may import viewer code: jhwp is meant to move to its own repository.

// Formats opened so far. Others are left to the caller. Stage 1 adds "hwpx".
const READY = [];

export class JhwpError extends Error {}

// "hwpx" (ZIP), "hwp" (5.0, compound file), "hwp3", or null.
export function detectFormat(bytes) {
  const starts = (...list) => list.every((value, i) => bytes[i] === value);
  if (starts(0x50, 0x4b, 3, 4)) return "hwpx";
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return "hwp";
  return String.fromCharCode(...bytes.subarray(0, 17)) === "HWP Document File" ? "hwp3" : null;
}

export const canOpen = bytes => READY.includes(detectFormat(bytes));

// Resolves to { element, destroy() }; element is the document as flowing HTML.
// Throws JhwpError with a message for the reader.
export async function open() {
  throw new JhwpError("아직 지원하지 않는 형식입니다.");
}
