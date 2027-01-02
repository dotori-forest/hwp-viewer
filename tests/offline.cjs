// After one document the viewer reopens and shows a document without a network,
// and the cache holds the viewer's files only.
const { chromium } = require("playwright");
const { serve } = require("./server.cjs");
const { makeSamples } = require("./samples.cjs");
function assert(cond, msg) { if (!cond) { console.error("FAIL:", msg); process.exitCode = 1; } else console.log("ok -", msg); }

(async () => {
  const [samples, server] = await Promise.all([makeSamples(), serve()]);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  // Like a phone, which has no Korean serif, even where this computer has one.
  await page.addInitScript(() => {
    const measure = CanvasRenderingContext2D.prototype.measureText;
    CanvasRenderingContext2D.prototype.measureText = function (text) { return text === "mil0123WQ" ? { width: 1 } : measure.call(this, text); };
  });
  const requests = [];
  context.on("request", request => requests.push(request.url()));
  await page.goto(server.url);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const files = () => page.evaluate(async () => (await (await caches.open("hwp-viewer")).keys()).map(r => r.url));
  assert(!(await files()).some(url => /vendor\/rhwp|\.woff2/.test(url)), "the engine is not stored before it is needed");
  await page.setInputFiles("#fileInput", { name: "a.hwpx", mimeType: "application/octet-stream", buffer: samples.hwpx });
  await page.waitForSelector("#reading:not([hidden])");
  const serif = async () => (await files()).filter(url => /myeongjo.*\.woff2/.test(url)).length;
  for (let i = 0; i < 100 && await serif() < 2; i++) await page.waitForTimeout(100);
  assert(await serif() === 2, "the serif font this document wants is kept on the device");
  assert(!requests.some(url => /vendor\/rhwp/.test(url)) && !(await files()).some(url => /vendor\/rhwp/.test(url)), "reading HWPX neither downloads nor stores the engine");
  await page.click("#closeDocBtn");
  await page.setInputFiles("#fileInput", { name: "a.hwp", mimeType: "application/octet-stream", buffer: samples.hwp });
  await page.waitForSelector(".page svg text", { timeout: 60000 });
  for (let i = 0; i < 100 && (await files()).filter(url => /vendor\/rhwp|\.woff2/.test(url)).length < 4; i++) await page.waitForTimeout(100);
  server.close(); // really offline
  await page.reload();
  // The real clipboard, not a stand-in
  await page.evaluate(text => navigator.clipboard.writeText(text), samples.hwpx.toString("base64"));
  await page.click("#pasteBtn");
  await page.waitForSelector("#reading:not([hidden])", { timeout: 60000 });
  await page.click("#originalBtn");
  await page.waitForSelector(".page svg text", { timeout: 60000 });
  assert(true, "opens a clipboard document offline, for reading and in the original look");
  const cached = await files();
  assert(cached.length > 10 && cached.every(url => url.startsWith(server.url)) && !cached.some(url => /\.hwpx?($|\?)/.test(url)), `cache holds ${cached.length} viewer files, no document`);
  assert(cached.every(url => /\?v=[0-9a-f]{10}$/.test(url) || /(\/|\.html)$/.test(url)), "every cached file has a content version, so updates replace it");
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
