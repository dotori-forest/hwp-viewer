// Clipboard text from the shortcut: names, line breaks, cut-off text and large documents.
const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

(async () => {
  const { decodePayload } = await import(pathToFileURL(path.join(__dirname, "../src/clipboardPayload.js")).href);
  const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 31) % 256));
  const text = bytes.toString("base64");
  const same = (input, name = "") => {
    const result = decodePayload(input);
    assert(result && Buffer.from(result.bytes).equals(bytes));
    assert.equal(result.name, name);
  };
  same(text);
  same(`\n${text}\n`);
  same(text.replace(/.{76}/g, "$&\r\n"));
  same(`data:application/octet-stream;base64,${text}`);
  same(`ihwp:휴가 신청서.hwp\n${text}`, "휴가 신청서.hwp");
  same(`ihwp:\r\n${text}`);
  for (const bad of ["", "안녕하세요 그냥 텍스트입니다 아무 내용", "https://example.com/abcdefg", text.slice(0, 101)]) assert.equal(decodePayload(bad), null);
  console.log("ok - names, line breaks, data: prefix and bad text");

  // Every cut of a document must be noticed; the whole one must pass.
  const { isWholeFile } = await import(pathToFileURL(path.join(__dirname, "../src/wholeFile.js")).href);
  const samples = await require("./samples.cjs").makeSamples();
  const files = Object.entries(samples).filter(([, value]) => Buffer.isBuffer(value));
  if (process.env.REAL) for (const f of require("fs").readdirSync(process.env.REAL)) if (/\.hwpx?$/.test(f)) files.push([f, require("fs").readFileSync(path.join(process.env.REAL, f))]);
  for (const [label, file] of files) {
    assert(isWholeFile(file), `${label} is whole`);
    for (let i = 1; i <= 400; i++) for (const cut of [file.length - i, Math.floor(file.length * i / 401)]) assert(!isWholeFile(file.subarray(0, cut)), `${label} cut at ${cut} of ${file.length}`);
  }
  console.log(`ok - ${files.length} documents: whole ones pass, cut ones do not`);

  const large = Buffer.alloc(30e6, 7);
  const result = decodePayload(large.toString("base64"));
  assert(Buffer.from(result.bytes).equals(large));
  console.log("ok - 30MB document decoded");
})().catch(error => { console.error(error); process.exit(1); });
