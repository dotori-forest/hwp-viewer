// How near "large letters" are to the original: the same words are looked up in the pages
// rhwp draws, and their colour, size, line spacing and indent compared, all in letters of
// the usual size. The shape of tables and the thickness of lines are compared with what
// the file says. The samples are not in this repository; see docs/jhwp-stage0.md.
//   node tests/jhwp/likeness.mjs <samples folder> <cache.json> <out.json> [root with src/] [every n-th]
// PICTURES=1 lists every picture that was compared.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { webkit } from "playwright";

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [dir, cacheFile, outFile, root = HERE, every = 1] = process.argv.slice(2);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2" };

// The characters rhwp draws: [char, page, x, y, size, colour], and the text area of each page.
async function originalOf(url) {
  if (!window.rhwp) {
    window.rhwp = await import("/vendor/rhwp/rhwp.js");
    const pen = document.createElement("canvas").getContext("2d");
    globalThis.measureTextWidth = (font, text) => { pen.font = font; return pen.measureText(text).width; };
    await rhwp.default({ module_or_path: "/vendor/rhwp/rhwp_bg.wasm" });
  }
  const doc = new rhwp.HwpDocument(new Uint8Array(await (await fetch(url)).arrayBuffer()));
  const chars = [], frames = [], images = [];
  for (let n = 0; n < Math.min(doc.pageCount(), 6 /* of each document */); n++) {
    const info = JSON.parse(doc.getPageInfo(n));
    frames.push([info.bodyLeft, info.bodyRight, info.columns.length]);
    const holder = document.createElement("div");
    holder.style.cssText = "position:absolute;top:0;left:0";
    holder.append(new DOMParser().parseFromString(doc.renderPageSvg(n), "image/svg+xml").documentElement);
    document.body.replaceChildren(holder);
    for (const t of holder.querySelectorAll("text")) {
      const box = t.getBoundingClientRect(), all = [...t.textContent].filter(c => c.trim());
      all.forEach((c, i) => chars.push([c, n, Math.round((box.left + box.width * i / all.length) * 10) / 10, Math.round((box.top + box.height / 2) * 10) / 10, parseFloat(t.getAttribute("font-size")), t.getAttribute("fill") ?? "#000000"]));
    }
    for (const t of holder.querySelectorAll("image")) { if (!t.closest("defs, pattern")) { const b = t.getBoundingClientRect(); images.push([n, b.left, b.width]); } }
  }
  doc.free();
  return { chars, frames, images };
}

async function compareIn([url, original]) {
  const { read } = await import("/src/jhwp/index.js");
  const { render } = await import("/src/jhwp/render.js");
  const doc = await read(new Uint8Array(await (await fetch(url)).arrayBuffer()));
  const { element } = render(doc);
  document.body.replaceChildren(element);
  const out = { paragraphs: [], tables: [], borders: [], scrolling: element.querySelectorAll(".jhwp-scroll[tabindex]").length, overflow: document.documentElement.scrollWidth - innerWidth, images: [] };
  const hex = c => `#${c.match(/\d+/g).slice(0, 3).map(n => (+n).toString(16).padStart(2, "0")).join("")}`;

  // ---------- tables and lines, against the file ----------
  const tops = doc.sections.flatMap(s => s.blocks.flatMap(p => p.inlines)).filter(i => i.type === "table" && i.cells.length > 1 && i.height > 0);
  const drawn = [...element.querySelectorAll(".jhwp-table")].filter(t => !t.parentElement.closest("td, th, .jhwp-box"));
  if (tops.length === drawn.length) tops.forEach((t, n) => {
    const width = t.cells.filter(c => c.row === 0).reduce((sum, c) => sum + c.width, 0);
    if (width) out.tables.push([t.height / width, drawn[n].offsetHeight / drawn[n].offsetWidth]);
    const cells = [...t.cells].sort((a, b) => a.row - b.row);
    const tds = [...drawn[n].rows].flatMap(r => [...r.cells]);
    if (tds.length === cells.length) cells.forEach((c, k) => { const look = getComputedStyle(tds[k]); for (const side of ["Top", "Left", "Right", "Bottom"]) { const b = c.borders?.[side.toLowerCase()]; if (b) out.borders.push([n, b.width, parseFloat(look[`border${side}Width`]), b.shape ?? ""]); } });
  });
  for (const el of element.querySelectorAll(".jhwp-picture")) {
    const page = el.closest(".jhwp-page"), b = el.getBoundingClientRect(), look = getComputedStyle(page), p = page.getBoundingClientRect();
    const left = p.left + parseFloat(look.paddingLeft), width = p.width - 2 * parseFloat(look.paddingLeft);
    out.images.push([(b.left + b.width / 2 - left) / width, b.width / width, b.width / parseFloat(look.fontSize), !!el.closest("td, th, .jhwp-box")]);
  }

  // ---------- words, against rhwp ----------
  const text = original.chars.map(c => c[0]).join("");
  const at = []; // a character outside the basic plane takes two places
  original.chars.forEach((c, i) => { for (let k = 0; k < c[0].length; k++) at.push(i); });
  const range = document.createRange();
  for (const p of element.querySelectorAll(".jhwp-p")) {
    if (p.closest(".jhwp-memos") || p.querySelector(".jhwp-p, .jhwp-contents")) continue;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT), chars = [];
    while (walker.nextNode() && chars.length < 400) {
      const node = walker.currentNode, holder = node.parentElement;
      if (holder.closest(".jhwp-missing, .jhwp-memo-mark, .jhwp-number, sup, sub, .jhwp-ruby, .jhwp-frame, .jhwp-overlap")) continue;
      const look = getComputedStyle(holder), marker = !!holder.closest(".jhwp-marker");
      const size = parseFloat(look.fontSize), color = hex(look.color), fitted = !!holder.closest("[style*=clamp]")?.closest(".jhwp-p");
      for (let i = 0; i < node.length; i++) if (node.data[i].trim()) chars.push([node.data[i], node, i, size, color, marker, fitted, !!holder.closest("a")]);
    }
    const own = chars.filter(c => !c[5]), key = own.slice(0, 40).map(c => c[0]).join("");
    if (key.length < 8) continue;
    const found = text.indexOf(key);
    if (found < 0 || text.indexOf(key, found + 1) >= 0) continue;
    const inTable = !!p.closest(".jhwp-table"), inBox = !!p.closest(".jhwp-box");
    let same = 0;
    while (same < own.length && text[found + same] === own[same][0]) same++;
    const theirs = own.slice(0, same).map((c, i) => original.chars[at[found + i]]);
    const first = theirs[0], lines = [[first[3], first[2]]];
    for (const c of theirs) if (c[1] === first[1] && c[3] - lines.at(-1)[0] > first[4] * .7) lines.push([c[3], c[2]]);
    // Back to what stands before the words on the same line, such as a number.
    let start = at[found];
    while (start > 0) { const c = original.chars[start - 1], now = original.chars[start]; if (c[1] !== first[1] || Math.abs(c[3] - first[3]) > first[4] * .5 || c[2] > now[2] || now[2] - c[2] > first[4] * 3) break; start--; }
    const rect = c => { range.setStart(c[1], c[2]); range.setEnd(c[1], c[2] + 1); return range.getBoundingClientRect(); };
    const page = p.closest(".jhwp-page"), left = page.getBoundingClientRect().left + parseFloat(getComputedStyle(page).paddingLeft);
    const mine = chars.map(rect), y = mine[0].top + mine[0].height / 2, next = mine.find(r => r.top + r.height / 2 - y > mine[0].height * .7);
    const look = getComputedStyle(p);
    out.paragraphs.push({
      words: key.slice(0, 16), place: inTable ? "table" : inBox ? "box" : "body", usual: parseFloat(getComputedStyle(inTable ? p.closest(".jhwp-table") : page).fontSize),
      letters: own.slice(0, same).map((c, i) => [theirs[i][4], c[3], theirs[i][5].toLowerCase(), c[4], c[6], c[7]]),
      step: lines.length > 1 ? (lines.at(-1)[0] - lines[0][0]) / (lines.length - 1) / first[4] : null, line: parseFloat(look.lineHeight) / parseFloat(look.fontSize),
      columns: original.frames[first[1]][2], align: look.textAlign,
      left: [original.chars[start][2] - original.frames[first[1]][0], mine[0].left - left],
      hang: lines.length > 1 && next ? [lines[1][1] - original.frames[first[1]][0], next.left - left] : null,
    });
  }
  return out;
}

const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.split("?")[0]);
  if (name === "/blank.html") { res.writeHead(200, { "content-type": "text/html" }); return res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/src/viewer.css"><link rel="stylesheet" href="/src/jhwp/jhwp.css"><style>body{display:block;height:auto;font-size:17px;letter-spacing:0;--sheet-padding:20px 16px 14px;--jhwp-myeongjo:"Nanum Myeongjo"}</style>'); }
  const file = name.startsWith("/samples/") ? path.join(dir, name.slice(9)) : path.join(root, name);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  res.end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const files = fs.readdirSync(dir, { recursive: true }).filter(f => /\.hwpx$/i.test(f) && fs.statSync(path.join(dir, f)).size < 3e6).map(f => f.replaceAll("\\", "/")).sort().filter((_, i) => i % every === 0);
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile)) : {};
const browser = await webkit.launch();
const results = {};
let next = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  const fresh = async () => { const page = await browser.newPage({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 3 }); await page.goto(`${origin}/blank.html`); return page; };
  let page = await fresh();
  while (next < files.length) {
    const file = files[next++], url = `/samples/${file.split("/").map(encodeURIComponent).join("/")}`;
    const run = (f, arg) => Promise.race([page.evaluate(f, arg), new Promise((_, no) => setTimeout(() => no(new Error("over 30s")), 30_000).unref())]);
    try {
      cache[file] ??= await run(originalOf, url).catch(error => ({ error: String(error).slice(0, 100) }));
      if (cache[file].error) { await page.close(); page = await fresh(); continue; }
      results[file] = await run(compareIn, [url, cache[file]]);
    } catch (error) { results[file] = { error: String(error).slice(0, 100) }; await page.close(); page = await fresh(); }
  }
}));
await browser.close();
server.close();
fs.writeFileSync(cacheFile, JSON.stringify(cache));
report(results);

function report(all) {
  const good = Object.entries(all).filter(([, r]) => !r.error);
  const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.floor(q * (list.length - 1))];
  const share = (list, ok) => `${(100 * list.filter(ok).length / list.length).toFixed(1)}% of ${list.length}`;
  const most = list => { const n = new Map(); for (const v of list) n.set(v, (n.get(v) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const colours = [], sizes = [], fitted = [], steps = [], lefts = [], hangs = [], wrong = { colour: new Map(), size: new Map(), step: new Map(), left: [], hang: [] };
  const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const [file, { paragraphs }] of good) {
    const base = {};
    for (const place of ["body", "table"]) base[place] = most(paragraphs.filter(p => (p.place === "table") === (place === "table")).flatMap(p => p.letters.map(l => l[0])));
    for (const p of paragraphs) {
      const own = base[p.place === "table" ? "table" : "body"];
      for (const [theirs, mine, a, b, fit, link] of p.letters) {
        if (!link) { colours.push(a === b); if (a !== b) count(wrong.colour, `${a} ${b}`); }
        const off = (mine / p.usual) / (theirs / own);
        if (fit && off < .95) fitted.push(off); else { sizes.push(off); if (Math.abs(off - 1) > .1) count(wrong.size, `${(theirs / own).toFixed(1)} as ${(mine / p.usual).toFixed(1)}`); }
      }
      if (p.step > .8 && p.step < 4) { steps.push(p.line / p.step); if (Math.abs(p.line / p.step - 1) > .05) count(wrong.step, `${p.step.toFixed(1)} as ${p.line.toFixed(1)}`); }
      if (p.place === "body" && p.columns === 1 && /^(start|left|justify)$/.test(p.align)) {
        const [a, b] = [p.left[0] / own, p.left[1] / p.usual];
        if (a > -1 && a < 15) { lefts.push(b - a); if (Math.abs(b - a) > .5) wrong.left.push([file, p.words, a.toFixed(1), b.toFixed(1)]); }
        if (p.hang && p.hang[0] / own < 15) { const d = p.hang[1] / p.usual - p.hang[0] / own; hangs.push(d); if (Math.abs(d) > .5) wrong.hang.push([file, p.words, (p.hang[0] / own).toFixed(1), (p.hang[1] / p.usual).toFixed(1), a.toFixed(1), b.toFixed(1)]); }
      }
    }
  }
  const top = map => [...map].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} x${n}`).join(", ");
  const tables = good.flatMap(([, r]) => r.tables).filter(([a]) => a > 0).map(([a, b]) => b / a);
  let pairs = 0, kept = 0, turned = 0, thin = 0, lines = 0;
  for (const [, r] of good) {
    const by = new Map();
    for (const [n, pt, px] of r.borders) { lines++; if (px < 1) thin++; if (!by.has(n)) by.set(n, new Map()); by.get(n).set(pt, Math.min(by.get(n).get(pt) ?? 99, px)); }
    for (const widths of by.values()) for (const [a, x] of widths) for (const [b, y] of widths) if (a >= b * 2) { pairs++; if (x > y) kept++; if (x < y) turned++; }
  }
  const pictures = good.flatMap(([file, r]) => (r.images.length === cache[file].images.length ? r.images.map((mine, i) => [mine, cache[file].images[i], cache[file].frames[cache[file].images[i][0]], most(r.paragraphs.filter(p => p.place !== "table").flatMap(p => p.letters.map(l => l[0])))]) : [])).filter(([m, , f, own]) => !m[3] && f[2] === 1 && own);
  const centre = pictures.map(([m, [, x, w], [l, r]]) => m[0] - (x + w / 2 - l) / (r - l)), wide = pictures.map(([m, [, , w], , own]) => m[2] / Math.min(w / own, m[2] / m[1])); // in letters, or all of the sheet
  if (process.env.PICTURES) pictures.forEach(([m, [n, x, w], [l, r], own], i) => console.log(n, 'centre', ((x + w / 2 - l) / (r - l)).toFixed(2), m[0].toFixed(2), 'width', (w / own).toFixed(1), m[2].toFixed(1)));
  console.log(`${good.length} documents, ${Object.keys(all).length - good.length} failed`);
  console.log(`colour the same: ${share(colours, Boolean)}   ${top(wrong.colour)}`);
  console.log(`size within 10%: ${share(sizes, r => Math.abs(r - 1) <= .1)}, made smaller to fit a line ${fitted.length}   ${top(wrong.size)}`);
  console.log(`line spacing within 5%: ${share(steps, r => Math.abs(r - 1) <= .05)}   ${top(wrong.step)}`);
  console.log(`indent within .5em: first line ${share(lefts, d => Math.abs(d) <= .5)}, second ${share(hangs, d => Math.abs(d) <= .5)}   half within ${quantile(lefts.map(Math.abs), .5)?.toFixed(2)}, 90% ${quantile(lefts.map(Math.abs), .9)?.toFixed(2)}`);
  console.log(`tables, height by width against paper: 10% ${quantile(tables, .1).toFixed(2)}, half ${quantile(tables, .5).toFixed(3)}, 90% ${quantile(tables, .9).toFixed(2)} of ${tables.length}; scrolling ${good.reduce((n, [, r]) => n + r.scrolling, 0)}`);
  console.log(`lines: ${lines}, under 1px ${thin}; of two in a table, one twice as thick, the thicker is drawn so: ${kept} of ${pairs}, the other way round ${turned}`);
  console.log(`pictures: centre within 5% of the width ${share(centre, d => Math.abs(d) <= .05)}, width within 10% ${share(wide, r => Math.abs(r - 1) <= .1)}`);
  console.log(`page scrolls sideways: ${good.filter(([, r]) => r.overflow > 0).length}`);
  fs.writeFileSync(outFile, JSON.stringify({ wrong: { left: wrong.left, hang: wrong.hang }, tables, results: Object.fromEntries(good.map(([f, r]) => [f, { scrolling: r.scrolling, tables: r.tables }])) }));
}
