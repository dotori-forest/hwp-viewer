// Reads the streams and plain text records of HWP 5.0 straight from the file, to
// check the reference engine and how streams are compressed. Not an engine.
import zlib from "node:zlib";

export function readCompound(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.readUInt32BE(0) !== 0xd0cf11e0) throw new Error("not a compound file");
  const sector = 1 << buf.readUInt16LE(30);
  const at = id => (id + 1) * sector;
  const tables = [];
  for (let i = 0; i < 109; i++) tables.push(buf.readUInt32LE(76 + i * 4));
  for (let id = buf.readUInt32LE(68); id < 0xfffffffa && tables.length < 1e5; id = buf.readUInt32LE(at(id) + sector - 4)) {
    for (let i = 0; i < sector / 4 - 1; i++) tables.push(buf.readUInt32LE(at(id) + i * 4));
  }
  const fat = tables.filter(id => id < 0xfffffffa).flatMap(id => Array.from({ length: sector / 4 }, (_, i) => (at(id) + i * 4 + 4 <= buf.length ? buf.readUInt32LE(at(id) + i * 4) : 0xffffffff)));
  const chain = (start, table, read) => {
    const parts = [];
    for (let id = start, n = 0; id < 0xfffffffa && n <= table.length; id = table[id] ?? 0xfffffffe, n++) parts.push(read(id));
    return Buffer.concat(parts);
  };
  const big = id => buf.subarray(at(id), at(id) + sector);
  const dir = chain(buf.readUInt32LE(48), fat, big);
  const miniTable = chain(buf.readUInt32LE(60), fat, big);
  const miniFat = Array.from({ length: miniTable.length / 4 }, (_, i) => miniTable.readUInt32LE(i * 4));
  const entries = [];
  for (let i = 0; i + 128 <= dir.length; i += 128) {
    entries.push({ name: dir.toString("utf16le", i, i + Math.max(0, dir.readUInt16LE(i + 64) - 2)), type: dir[i + 66], left: dir.readUInt32LE(i + 68), right: dir.readUInt32LE(i + 72), child: dir.readUInt32LE(i + 76), start: dir.readUInt32LE(i + 116), size: dir.readUInt32LE(i + 120) });
  }
  const mini = chain(entries[0].start, fat, big);
  const streams = new Map();
  const seen = new Set();
  const visit = (id, path) => {
    const e = entries[id];
    if (!e || seen.has(id)) return;
    seen.add(id);
    visit(e.left, path);
    if (e.type === 1) visit(e.child, `${path}${e.name}/`);
    if (e.type === 2) {
      streams.set(path + e.name, () => (e.size < 4096 ? chain(e.start, miniFat, n => mini.subarray(n * 64, n * 64 + 64)) : chain(e.start, fat, big)).subarray(0, e.size));
    }
    visit(e.right, path);
  };
  visit(entries[0].child, "");
  return streams;
}

// { data, trailing }: trailing is the number of bytes left after the deflate data.
export function inflate(packed) {
  const { buffer, engine } = zlib.inflateRawSync(packed, { info: true });
  return { data: buffer, trailing: packed.length - engine.bytesWritten };
}

export function header(streams) {
  const flags = streams.get("FileHeader")().readUInt32LE(36);
  return { compressed: !!(flags & 1), encrypted: !!(flags & 2), distributed: !!(flags & 4) };
}

// Text of every PARA_TEXT record, controls left out.
export function rawText(data) {
  let text = "";
  for (let at = 0; at + 4 <= data.length;) {
    const head = data.readUInt32LE(at);
    at += 4;
    let size = head >>> 20;
    if (size === 0xfff) { size = data.readUInt32LE(at); at += 4; }
    if ((head & 0x3ff) === 67) {
      for (let i = at; i + 2 <= Math.min(at + size, data.length); i += 2) {
        const code = data.readUInt16LE(i);
        if (code >= 32) text += String.fromCharCode(code);
        else if (code === 24) text += "-";
        else if (![0, 10, 13, 25, 26, 27, 28, 29, 30, 31].includes(code)) i += 14; // an 8-unit control
      }
    }
    at += size;
  }
  return text;
}
