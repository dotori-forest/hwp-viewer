// Compares our page boundaries with those of @rhwp/core:
//   node tests/jhwp/verify.mjs <samples> result.json && node tests/jhwp/pages.mjs <samples> result.json
// A page is right when what we show first and last on it is on rhwp's page of the same
// place. rhwp is near the truth, not the truth; see docs/jhwp-stage1.md.
import { fork } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [dir, result] = process.argv.slice(2);
const bare = text => text.replace(/[\s\u0019\ufffc]/g, "");

if (process.send) {
  globalThis.measureTextWidth = (font, text) => {
    const size = parseFloat(font.match(/([\d.]+)px/)?.[1] ?? 10);
    return [...text].reduce((sum, c) => sum + (c.charCodeAt(0) >= 0x1100 ? size : size / 2), 0);
  };
  const rhwp = await import("@rhwp/core");
  await rhwp.default({ module_or_path: fs.readFileSync(fileURLToPath(new URL("../../node_modules/@rhwp/core/rhwp_bg.wasm", import.meta.url))) });
  process.on("message", name => {
    if (!name) process.exit(0);
    let pages = null;
    try {
      const doc = new rhwp.HwpDocument(fs.readFileSync(path.join(dir, name)));
      pages = Array.from({ length: doc.pageCount() }, (_, i) => ({ number: JSON.parse(doc.getPageInfo(i)).pageNumber, text: JSON.parse(doc.getPageText(i)) }));
      doc.free();
    } catch { /* not one that rhwp opens */ }
    process.send({ name, pages });
  });
  process.send({});
} else {
  const ours = JSON.parse(fs.readFileSync(result, "utf8"));
  const names = Object.keys(ours).filter(name => ours[name].pages);
  const rows = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, () => new Promise(resolve => {
    const worker = fork(fileURLToPath(import.meta.url), [dir, result]);
    worker.on("message", ({ name, pages }) => {
      if (pages) rows.push(row(name, ours[name].pages, pages));
      worker.send(next < names.length ? names[next++] : "");
    });
    worker.on("exit", resolve);
  })));
  const sum = (list, key) => list.reduce((total, r) => total + r[key], 0);
  const share = (a, b) => `${a} of ${b} (${(a / b * 100).toFixed(1)}%)`;
  const report = (what, list) => {
    const same = list.filter(r => r.count === r.theirs);
    console.log(`${what}: ${list.length} documents, same page count ${share(same.length, list.length)}, same numbers ${same.filter(r => r.numbers).length}`);
    console.log(`  first text ${share(sum(list, "firstRight"), sum(list, "firsts"))}, last text ${share(sum(list, "lastRight"), sum(list, "lasts"))}`);
  };
  const known = rows.filter(r => r.known);
  report("with page numbers", known);
  report("  of several pages", known.filter(r => r.theirs > 1));
  const none = rows.filter(r => !r.known);
  console.log(`without: ${none.length}, of several pages ${none.filter(r => r.theirs > 1).length}`);
  for (const r of known.filter(r => r.count !== r.theirs || r.firstRight < r.firsts).sort((a, b) => b.theirs - a.theirs).slice(0, +(process.env.LIST ?? 25)))
    console.log(`  ${r.count}/${r.theirs} first ${r.firstRight}/${r.firsts} last ${r.lastRight}/${r.lasts} ${r.name} ${r.wrong}`);
}

function row(name, { numbers, count, pages }, theirs) {
  const out = { name, known: !!numbers, count, theirs: theirs.length, numbers: !!numbers?.every((n, i) => n === theirs[i]?.number), firsts: 0, firstRight: 0, lasts: 0, lastRight: 0, wrong: "" };
  for (const [i, { first, last }] of Object.entries(pages)) {
    const text = bare(theirs[i]?.text ?? "");
    for (const [key, value] of [["first", first], ["last", last]]) {
      if (!value || !theirs.some(t => bare(t.text).includes(value))) continue; // rhwp writes it differently
      out[`${key}s`]++;
      if (text.includes(value)) out[`${key}Right`]++;
      else out.wrong ||= `page ${+i + 1} ${key}`;
    }
  }
  return out;
}
