// Sample documents made with the full rhwp engine, so no real document is in the repository.
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const PAGES = 12;

async function makeSamples() {
  const pkg = path.join(__dirname, "../node_modules/@rhwp/core");
  const rhwp = await import(pathToFileURL(path.join(pkg, "rhwp.js")).href);
  globalThis.measureTextWidth = (font, text) => text.length * parseFloat(font.match(/([\d.]+)px/)?.[1] ?? 10);
  await rhwp.default({ module_or_path: fs.readFileSync(path.join(pkg, "rhwp_bg.wasm")) });
  const doc = rhwp.HwpDocument.createEmpty();
  doc.createBlankDocument();
  for (let i = 0; i < PAGES; i++) {
    const text = `${i + 1}쪽 휴가 신청서 — 신청인 홍길동`;
    doc.insertText(0, i, 0, text);
    if (i < PAGES - 1) doc.insertPageBreak(0, i, text.length);
  }
  const samples = {
    hwp: Buffer.from(doc.exportHwp()),
    hwpx: Buffer.from(doc.exportHwpx()),
    lockedHwp: Buffer.from(doc.exportHwpWithPassword("test1234")),
    lockedHwpx: Buffer.from(doc.exportHwpxWithPassword("test1234")),
  };
  doc.free();
  return samples;
}

module.exports = { makeSamples, PAGES };
