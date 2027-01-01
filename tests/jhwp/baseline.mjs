// Measures how the current engine (rhwp) reads every sample, as the line jhwp is
// compared with. The samples are not in this repository; docs/jhwp-stage0.md says
// where they come from. <out> ending in .tsv keeps only the numbers to compare.
//   node tests/jhwp/baseline.mjs <samples folder> <out.json | out.tsv> [rhwp folder]
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { detectFormat } from "../../src/jhwp/index.js";
import { walk } from "../../src/jhwp/model.js";
import { compare, outline } from "./compare.mjs";
import { header, inflate, rawText, readCompound } from "./hwp-raw.mjs";
import { readHwpx, unzip } from "./hwpx-reference.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const count = s => s.normalize("NFC").replace(/[\s\u00a0\u200b\u3000\ufeff\ufffc]+/g, "").length;

function inspectHwp(bytes) {
  const streams = readCompound(bytes);
  const flags = header(streams);
  const out = { ...flags, trailing: {}, gzip: 0, sections: 0, raw: 0 };
  if (flags.encrypted || flags.distributed) return out;
  for (const [name, read] of streams) {
    if (!/^(DocInfo$|BodyText\/|BinData\/)/.test(name)) continue;
    const packed = read();
    let data = packed;
    if (flags.compressed) {
      try {
        const result = inflate(packed);
        data = result.data;
        out.trailing[result.trailing] = (out.trailing[result.trailing] ?? 0) + 1;
        const tail = packed.subarray(packed.length - 8);
        if (result.trailing === 8 && tail.readUInt32LE(0) === zlib.crc32(data) && tail.readUInt32LE(4) === data.length >>> 0) out.gzip++;
      } catch { out.trailing.stored = (out.trailing.stored ?? 0) + 1; }
    }
    if (name.startsWith("BodyText/")) { out.sections++; out.raw += count(rawText(data)); }
  }
  return out;
}

async function measure(file, rhwp) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const result = { size: bytes.length, format: detectFormat(bytes) };
  try { if (result.format === "hwp") result.file = inspectHwp(bytes); } catch (e) { result.file = { error: String(e.message ?? e).slice(0, 100) }; }
  let source = null;
  if (result.format === "hwpx") {
    try {
      source = readHwpx(bytes);
      const files = unzip(bytes);
      const sizes = [...files].filter(([n]) => /section\d+\.xml$/i.test(n)).map(([, read]) => read().length);
      result.file = { sections: sizes.length, largestXml: Math.max(...sizes) };
    } catch (e) { result.file = { error: String(e.message ?? e).slice(0, 100) }; }
  }
  const start = performance.now();
  let doc;
  try { doc = new rhwp.HwpDocument(bytes); } catch (e) { return { ...result, open: String(e.message ?? e).slice(0, 160) }; }
  result.open = "ok";
  result.ms = Math.round(performance.now() - start);
  result.pages = doc.pageCount();
  const read = readHwpx(doc.exportHwpx());
  const o = outline(read);
  const size = list => list.reduce((n, s) => n + s.length, 0);
  Object.assign(result, { body: size(o.lines.body), note: size(o.lines.note), margin: size(o.lines.margin), tables: o.tables, images: o.images, textboxes: o.textboxes, placeholders: o.placeholders, cells: 0, widest: 0 });
  walk(read, node => { if (node.type === "table") { result.cells += node.cells.length; result.widest = Math.max(result.widest, node.cols); } });
  if (source) result.compare = compare(source, read);
  doc.free();
  return result;
}

if (isMainThread) {
  const [dir, out, engine = path.join(here, "../../node_modules/@rhwp/core")] = process.argv.slice(2).map(p => path.resolve(p));
  const files = fs.readdirSync(dir, { recursive: true }).filter(f => /\.hwpx?$/i.test(f)).map(f => f.replaceAll("\\", "/")).sort();
  const results = {};
  let next = 0;
  // A crash or a hang costs one document: its worker is replaced.
  const lane = () => new Promise(done => {
    let worker, timer, name;
    const start = () => {
      worker = new Worker(fileURLToPath(import.meta.url), { workerData: { engine }, resourceLimits: { maxOldGenerationSizeMb: 4096 } });
      worker.on("message", m => { clearTimeout(timer); if (m) results[name] = m; give(); });
      worker.on("error", e => fail(String(e.message ?? e).slice(0, 160)));
    };
    const fail = why => { clearTimeout(timer); worker.removeAllListeners(); worker.on("error", () => {}); worker.terminate(); results[name] = { open: `crash: ${why}` }; start(); };
    const give = () => {
      if (next >= files.length) { worker.terminate(); return done(); }
      name = files[next++];
      timer = setTimeout(() => fail("over 60s"), 60_000);
      worker.postMessage(path.join(dir, name));
    };
    start();
  });
  const began = Date.now();
  await Promise.all(Array.from({ length: +(process.env.LANES ?? 8) }, lane));
  const columns = ["format", "open", "pages", "body", "note", "margin", "tables", "images", "textboxes", "cells"];
  const row = f => [f, ...columns.map(c => String(results[f][c] ?? "").replace(/\s+/g, " "))].join("\t");
  fs.writeFileSync(out, out.endsWith(".tsv")
    ? [["file", ...columns].join("\t"), ...files.map(row), ""].join("\n")
    : JSON.stringify(Object.fromEntries(files.map(f => [f, results[f]])), null, 1));
  console.log(`${files.length} documents, ${Math.round((Date.now() - began) / 1000)}s`);
} else {
  const rhwp = await import(pathToFileURL(path.join(workerData.engine, "rhwp.js")).href);
  globalThis.measureTextWidth = (font, text) => { const px = parseFloat(font.match(/([\d.]+)px/)?.[1] ?? 10); let w = 0; for (const c of text) w += c.codePointAt(0) < 128 ? px * 0.5 : px * 0.95; return w; };
  rhwp.initSync({ module: fs.readFileSync(path.join(workerData.engine, "rhwp_bg.wasm")) });
  parentPort.on("message", async file => {
    try { parentPort.postMessage(await measure(file, rhwp)); } catch (e) { setImmediate(() => { throw e; }); }
  });
  parentPort.postMessage(null);
}
