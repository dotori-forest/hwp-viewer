// Tells from its own structure whether a document arrived to the last byte.
// Used when the end mark of an address is missing. Unsure means false.
export function isWholeFile(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (view.getUint32(0) === 0x504b0304) return isWholeZip(view);
    if (view.getUint32(0) === 0xd0cf11e0 && view.getUint32(4) === 0xa1b11ae1) return isWholeCompound(view);
  } catch { /* a RangeError: something points past the end */ }
  return false;
}

// HWPX: the end record must be the very last thing and the directory right before it.
function isWholeZip(view) {
  const size = view.byteLength;
  for (let at = size - 22; at >= Math.max(0, size - 65557); at--) {
    if (view.getUint32(at) !== 0x504b0506 || at + 22 + view.getUint16(at + 20, true) !== size) continue;
    const length = view.getUint32(at + 12, true);
    const start = view.getUint32(at + 16, true);
    return start + length === at && view.getUint32(start) === 0x504b0102;
  }
  return false;
}

// HWP: every sector the allocation table (FAT) marks as used must be there.
function isWholeCompound(view) {
  const sector = 1 << view.getUint16(30, true); // 512 or 4096
  const tables = view.getUint32(44, true);
  // Up to 109 tables are listed in the header, enough for 7MB; an address holds less.
  if ((sector !== 512 && sector !== 4096) || tables < 1 || tables > 109) return false;
  let last = -1;
  for (let t = 0; t < tables; t++) {
    const start = (view.getUint32(76 + t * 4, true) + 1) * sector;
    for (let i = 0; i < sector / 4; i++) {
      if (view.getUint32(start + i * 4, true) !== 0xffffffff) last = Math.max(last, t * (sector / 4) + i);
    }
  }
  return last >= 0 && (last + 2) * sector <= view.byteLength;
}
