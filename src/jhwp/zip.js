// Reads a ZIP with the browser's own decompressor.
import { JhwpError, LIMITS } from "./model.js";

// The other engine may still recover something, and knows what to advise.
const damaged = () => new JhwpError("파일이 손상되었거나 일부가 잘렸습니다.", { handOff: true });
const tooLarge = () => new JhwpError("문서가 너무 커서 이 화면에서는 읽을 수 없습니다.");

// { names, has(name), read(name) -> Promise<Uint8Array> }
export function openZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = at => view.getUint16(at, true);
  const u32 = at => view.getUint32(at, true);
  const entries = new Map();
  try {
    let end = bytes.length - 22;
    const stop = Math.max(0, end - 0xffff); // a comment may follow the end record
    while (end >= stop && u32(end) !== 0x06054b50) end--;
    if (end < stop) throw damaged();
    const decoder = new TextDecoder();
    let at = u32(end + 16);
    for (let left = u16(end + 10); left > 0; left--) {
      if (u32(at) !== 0x02014b50) throw damaged();
      const nameLength = u16(at + 28);
      const local = u32(at + 42);
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      const size = u32(at + 20);
      if (start + size > bytes.length) throw damaged();
      entries.set(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)), { method: u16(at + 10), start, size });
      at += 46 + nameLength + u16(at + 30) + u16(at + 32);
    }
  } catch (error) {
    throw error instanceof JhwpError ? error : damaged(); // reading past the end
  }

  const room = { text: LIMITS.textBytes, pictures: LIMITS.pictureBytes };
  return {
    names: [...entries.keys()],
    has: name => entries.has(name),
    async read(name) {
      const entry = entries.get(name);
      if (!entry) throw damaged();
      const packed = bytes.subarray(entry.start, entry.start + entry.size);
      const kind = /(^|\/)BinData\//i.test(name) ? "pictures" : "text";
      const most = kind === "text" ? room.text : Math.min(room.pictures, LIMITS.onePicture);
      if (entry.method !== 0 && entry.method !== 8) throw damaged();
      if (entry.method === 0 && packed.length > most) throw tooLarge();
      const data = entry.method === 0 ? packed : await inflate(packed, "deflate-raw", most);
      room[kind] -= data.length; // also what was stored as it is: many names can share the same bytes
      return data;
    },
  };
}

// The size is checked while unpacking: what a file says about itself is not trusted.
export async function inflate(packed, format, room) {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    let step;
    try { step = await reader.read(); } catch { throw damaged(); }
    if (step.done) break;
    size += step.value.length;
    if (size > room) {
      reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(step.value);
  }
  const data = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { data.set(chunk, at); at += chunk.length; }
  return data;
}
