// Opens every HWPX sample with jhwp in a real browser at phone width and compares it
// with the separate reference reader: the model it reads, and the text that ends up on
// the page. The samples are not in this repository; see docs/jhwp-stage0.md.
//   node tests/jhwp/verify.mjs <samples folder> <out.json> [chromium|webkit] [name part]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, devices, webkit } from "playwright";
import { parts, framedNumber } from "../../src/jhwp/symbols.js";
import { TO_RIGHT, walk } from "../../src/jhwp/model.js";
import { compare, outline, overLimit } from "./compare.mjs";
import { readHwpx } from "./hwpx-reference.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

// Runs in the page. Returns the model without its pictures and what the page shows.
async function openInPage(url) {
  const { canOpen, read } = await import("/src/jhwp/index.js");
  const { render } = await import("/src/jhwp/render.js");
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const body = document.getElementById("readingBody");
  document.getElementById("reading").hidden = false;
  document.getElementById("empty").hidden = true;
  let at = performance.now();
  const lap = () => { const now = performance.now(); const ms = Math.round(now - at); at = now; return ms; };
  if (!canOpen(bytes)) return { error: "not HWPX", handOff: true };
  let doc;
  try { doc = await read(bytes); } catch (error) { return { error: error.message, handOff: error.handOff, known: error.constructor.name === "JhwpError" }; }
  const times = { read: lap() };
  const { element, missing, destroy } = render(doc);
  times.render = lap();
  body.replaceChildren(element);
  const viewer = document.getElementById("viewer");
  const overflow = viewer.scrollWidth - viewer.clientWidth;
  times.layout = lap();
  // The sheet cuts off what hangs over its edge, which may only be spaces.
  const limit = body.getBoundingClientRect().right + 1;
  const outside = rects => [...rects].some(r => r.width && r.right > limit);
  let hidden = 0;
  const shown = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (shown.nextNode()) {
    const node = shown.currentNode;
    if (!node.data.trim() || node.parentElement.closest(".jhwp-scroll")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!outside(range.getClientRects())) continue;
    for (let i = 0; i < node.length; i++) {
      if (!node.data[i].trim()) continue;
      range.setStart(node, i); range.setEnd(node, i + 1);
      if (outside(range.getClientRects())) hidden++;
    }
  }
  hidden += [...element.querySelectorAll(".jhwp-picture")].filter(img => !img.closest(".jhwp-scroll") && outside([img.getBoundingClientRect()])).length;
  const counts = {};
  const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    if (nodes.currentNode.parentElement.closest(".jhwp-missing, .jhwp-marker, .jhwp-number, .jhwp-page-number, .jhwp-memo-mark, .jhwp-memo-number, .jhwp-memo-by, .jhwp-control")) continue;
    for (const c of nodes.currentNode.data) counts[c] = (counts[c] ?? 0) + 1;
  }
  const edge = body.getBoundingClientRect().right + 1;
  const cut = [...element.querySelectorAll(":scope > section > *")].filter(el => el.getBoundingClientRect().right > edge).length;
  const size = { height: element.offsetHeight, nodes: element.getElementsByTagName("*").length, scrolling: element.querySelectorAll(".jhwp-scroll[tabindex]").length };
  destroy();
  body.replaceChildren();
  return { model: { ...doc, images: undefined }, missing, counts, overflow, cut: cut + hidden, times, size };
}

// The characters a page must show for this model: body only, drawn as render.js draws them.
function expected(doc) {
  const counts = {};
  walk(doc, (node, place) => {
    if (node.type !== "paragraph" || !/^(body|memo)$/.test(place)) return;
    for (const i of node.inlines) {
      if (i.type !== "text" || !i.text.trim()) continue;
      const shown = framedNumber(i.text)?.text ?? parts(i.text).map(p => p.text ?? p).join("");
      for (const c of shown) counts[c] = (counts[c] ?? 0) + 1;
    }
  });
  return counts;
}
// Where every page of ours begins and ends, for pages.mjs to look up in rhwp's pages.
function edges(doc) {
  const { numbers, count } = doc.pages;
  const pages = {};
  for (const p of doc.sections.flatMap(section => section.blocks)) {
    const text = outline({ sections: [{ blocks: [{ ...p, page: undefined, continued: false }], headers: [], footers: [] }] }).lines.body.join("").replace(/[\s\u0019\ufffc]/g, "");
    if (!text) continue;
    (pages[p.page] ??= {}).first ??= text.slice(0, 12);
    (pages[p.endPage ?? p.page] ??= {}).last = text.slice(-12);
  }
  return { numbers, count, pages };
}
const markersOf = doc => {
  const out = [];
  walk(doc, (node, place) => { if (node.marker && place === "body") out.push([node.marker, node.inlines.filter(i => i.type === "text").map(i => i.text).join("")]); });
  return out;
};
const lineDifference = (a, b) => {
  const [x, y] = [a, b].map(doc => outline(doc).lines.body);
  return [x.filter(l => !y.includes(l)), y.filter(l => !x.includes(l))].map(l => l.slice(0, 5).map(s => s.slice(0, 160)));
};
const BLANK = /[\s\u00a0\u200b\u3000\ufeff\ufffc\u0019\ufe0e]/;
function difference(want, got) {
  let missing = 0, extra = 0, which = "";
  for (const c of new Set([...Object.keys(want), ...Object.keys(got)])) {
    if (BLANK.test(c)) continue;
    const d = (want[c] ?? 0) - (got[c] ?? 0);
    if (d > 0) missing += d; else extra -= d;
    if (d) which += `${c}${-d}`;
  }
  return { missing, extra, ...(which && { which: which.slice(0, 80) }) };
}

async function lane(samples, browserName) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = name.startsWith("/samples/") ? path.join(samples, name.slice(9)) : path.join(ROOT, name);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(20000 + process.pid % 20000, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await { chromium, webkit }[browserName].launch();
  const { defaultBrowserType, ...phone } = devices["iPhone 15"];
  let page, requests;
  const fresh = async () => {
    const context = await browser.newContext({ ...phone, viewport: { width: 390, height: 700 }, serviceWorkers: "block" });
    page = await context.newPage();
    requests = [];
    page.on("request", r => { if (!r.url().startsWith(origin) && !r.url().startsWith("data:") || /\.wasm/.test(r.url())) requests.push(r.url()); });
    await page.goto(`${origin}/index.html`);
  };
  await fresh();
  process.on("message", async name => {
    if (!name) { await browser.close(); process.exit(0); }
    const out = {};
    try {
      const url = `/samples/${name.split("/").map(encodeURIComponent).join("/")}`;
      const limit = new Promise((_, reject) => setTimeout(() => reject(new Error("over 60s")), 60_000).unref());
      const { model, counts, ...rest } = await Promise.race([page.evaluate(openInPage, url), limit]);
      Object.assign(out, rest, process.env.LINES && { counts });
      if (model) {
        const want = readHwpx(new Uint8Array(fs.readFileSync(path.join(samples, name))));
        walk(model, node => node.inlines?.forEach(i => { if (i.text) i.text = i.text.replaceAll(TO_RIGHT, "\t"); }));
        const o = outline(model);
        Object.assign(out, { compare: compare(want, model), page: difference(expected(want), counts), ...(process.env.LINES && { lines: lineDifference(want, model), markers: markersOf(model) }), textboxes: [outline(want).textboxes, o.textboxes], placeholders: o.placeholders , pages: edges(model) });
      }
      out.requests = requests.splice(0);
    } catch (error) {
      out.crash = String(error.message ?? error).slice(0, 200);
      await page.context().close().catch(() => {});
      await fresh();
    }
    process.send({ name, out });
  });
  process.send({});
}

if (process.send) await lane(process.argv[2], process.argv[3]);
else {
  const [dir, out, browserName = "chromium", part = ""] = process.argv.slice(2);
  const files = fs.readdirSync(dir, { recursive: true }).filter(f => /\.hwpx$/i.test(f)).map(f => f.replaceAll("\\", "/")).filter(f => f.includes(part)).sort();
  const results = {};
  const began = Date.now();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(files.length, +(process.env.LANES ?? 6)) }, () => new Promise((resolve, reject) => {
    const worker = fork(fileURLToPath(import.meta.url), [path.resolve(dir), browserName]);
    worker.on("message", ({ name, out: result }) => {
      if (name) results[name] = result;
      if (next < files.length) worker.send(files[next++]); else worker.send("");
    });
    worker.on("exit", code => (code ? reject(new Error(`lane ${code}`)) : resolve()));
  })));
  fs.writeFileSync(out, JSON.stringify(Object.fromEntries(files.map(f => [f, results[f]])), null, 1));
  report(results, Math.round((Date.now() - began) / 1000), browserName);
}

function report(results, seconds, browserName) {
  const all = Object.entries(results);
  const read = all.filter(([, r]) => r.compare);
  const sum = pick => read.reduce((n, [, r]) => n + pick(r), 0);
  const percent = (a, b) => `${a} / ${b} (${(100 * a / b).toFixed(4)}%)`;
  const list = (title, rows) => rows.length && console.log(`  ${title}: ${rows.length}\n${rows.slice(0, 12).map(r => `    ${r}`).join("\n")}`);
  console.log(`${browserName}: ${all.length} documents in ${seconds}s, read ${read.length}, left to rhwp ${all.filter(([, r]) => r.handOff).length}`);
  list("crashed", all.filter(([, r]) => r.crash).map(([f, r]) => `${f} ${r.crash}`));
  list("refused", all.filter(([, r]) => r.error && !r.handOff).map(([f, r]) => `${f} ${r.error}`));
  for (const place of ["body", "note", "memo", "margin"]) {
    const total = sum(r => r.compare[place].total);
    console.log(`${place}: missing ${percent(sum(r => r.compare[place].missing), total)}, extra ${sum(r => r.compare[place].extra)}, moved ${sum(r => r.compare[place].moved)}`);
    list("differs", read.filter(([, r]) => ["missing", "extra", "moved"].some(k => r.compare[place][k])).map(([f, r]) => `${f} ${JSON.stringify(r.compare[place])}`));
  }
  const worst = overLimit(read.map(([f, r]) => [f, r.compare.body]));
  console.log(`documents missing over 1% of their body: ${worst.length}`);
  for (const [f, r] of worst) console.log(`    ${(100 * r.missing / r.total).toFixed(1)}%  ${r.missing} of ${r.total}  ${f}`);
  const empty = read.filter(([, r]) => !r.compare.body.total).length;
  console.log(`  ${empty} documents have no body text to lose`);
  console.log(`on the page: missing ${sum(r => r.page.missing)}, extra ${sum(r => r.page.extra)}`);
  list("differs", read.filter(([, r]) => r.page.missing || r.page.extra).map(([f, r]) => `${f} ${JSON.stringify(r.page)}`));
  for (const what of ["tables", "images"]) {
    console.log(`${what}: ${sum(r => r.compare[what][1])} of ${sum(r => r.compare[what][0])}`);
    list("differs", read.filter(([, r]) => r.compare[what][0] !== r.compare[what][1]).map(([f, r]) => `${f} ${r.compare[what]}`));
  }
  list("scrolls sideways", read.filter(([, r]) => r.overflow > 0 || r.cut).map(([f, r]) => `${f} ${r.overflow}px, ${r.cut} cut`));
  list("requests", all.filter(([, r]) => r.requests?.length).map(([f, r]) => `${f} ${r.requests[0]}`));
  const ms = read.map(([f, r]) => [r.times.read + r.times.render + r.times.layout, f, r.times]).sort((a, b) => a[0] - b[0]);
  const at = q => ms[Math.floor(q * (ms.length - 1))]?.[0];
  console.log(`ms: half ${at(.5)}, 95% ${at(.95)}, longest ${ms.slice(-3).map(m => `${m[0]} ${m[1]} ${JSON.stringify(m[2])}`).join("; ")}`);
}
