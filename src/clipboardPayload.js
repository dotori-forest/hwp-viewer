// The iPhone shortcut copies a document to the clipboard as Base64 text, with an
// optional first line "ihwp:<file name>". Returns { name, bytes }, or null when
// the text is not such a payload or was cut off.
export function decodePayload(text) {
  let body = text.trim();
  let name = "";
  const head = /^ihwp:([^\r\n]*)\r?\n/i.exec(body);
  if (head) {
    name = head[1].trim();
    body = body.slice(head[0].length);
  }
  body = body.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (body.length < 16 || body.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return null;
  // Decoded in slices so a large document needs no single huge string.
  const step = 1 << 20; // a multiple of 4
  const parts = [];
  let length = 0;
  try {
    for (let i = 0; i < body.length; i += step) {
      const part = Uint8Array.from(atob(body.slice(i, i + step)), c => c.charCodeAt(0));
      parts.push(part);
      length += part.length;
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return { name, bytes };
}
