// First visit, then one document: what is downloaded and how long it takes.
//   node tests/jhwp/measure.cjs <document> <built site>... 
// Files are sent gzipped like GitHub Pages. Chromium only: it can slow the network.
const fs = require("fs");
const http = require("http");
const path = require("path");
const zlib = require("zlib");
const { chromium, devices } = require("playwright");

const NETWORKS = { "50Mbps": [50, 30], "10Mbps": [10, 60], "3Mbps": [3, 100] };
const WAITS = [0, 5]; // seconds between the page and choosing a document
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };

function serve(site) {
  const cache = new Map();
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, "http://x").pathname.slice(1) || "index.html";
    const file = path.join(site, name);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    const plain = /\.(png|woff2)$/.test(name);
    if (!cache.has(name)) cache.set(name, plain ? fs.readFileSync(file) : zlib.gzipSync(fs.readFileSync(file)));
    const body = cache.get(name);
    res.writeHead(200, { "content-type": TYPES[path.extname(name)] ?? "application/octet-stream", "content-length": body.length, "cache-control": "max-age=600", ...(plain ? {} : { "content-encoding": "gzip" }) });
    res.end(body);
  });
  return new Promise(resolve => server.listen(20000 + Math.floor(Math.random() * 20000), "127.0.0.1", () => resolve(server)));
}

(async () => {
  const [document, ...sites] = process.argv.slice(2);
  const browser = await chromium.launch();
  const jobs = sites.flatMap(site => Object.keys(NETWORKS).flatMap(net => WAITS.map(wait => ({ site, net, wait }))));
  const rows = [];
  for (const { site, net, wait } of jobs) {
    const server = await serve(site);
    const { defaultBrowserType, ...phone } = devices["iPhone 15"];
    const context = await browser.newContext({ ...phone, serviceWorkers: "block" });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const [mbps, latency] = NETWORKS[net];
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: mbps * 125000, uploadThroughput: mbps * 125000 });
    let bytes = 0;
    cdp.on("Network.loadingFinished", e => { bytes += e.encodedDataLength; });
    await page.goto(`http://localhost:${server.address().port}/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector("svg.icon")); // the script runs
    await page.waitForTimeout(wait * 1000);
    const before = bytes;
    const start = Date.now();
    await page.setInputFiles("#fileInput", document);
    await page.waitForSelector(".page svg, #reading > *", { timeout: 120000 });
    rows.push({ site: path.basename(path.resolve(site, "../..")), net, waitSec: wait, openSec: ((Date.now() - start) / 1000).toFixed(1), kbBefore: Math.round(before / 1024), kbTotal: Math.round(bytes / 1024) });
    await context.close();
    server.close();
  }
  console.table(rows);
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
