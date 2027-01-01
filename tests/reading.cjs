// How the viewer and jhwp work together, with a stand-in for jhwp so that failures can
// be made at will: reading view, original look on demand, and what a failure offers.
const { chromium, webkit, devices } = require("playwright");
const { serve } = require("./server.cjs");
const { makeSamples } = require("./samples.cjs");

const STAND_IN = `
export class JhwpError extends Error { handOff = false; }
export const canOpen = bytes => bytes[0] === 0x50;
export async function open(bytes) {
  if (window.quiet) throw Object.assign(new JhwpError("암호"), { handOff: true });
  if (bytes.length % 2) throw new JhwpError("이 문서는 읽을 수 없습니다.");
  const element = document.createElement("div");
  const pages = [3, 4, 1, 2, 3].map(n => {
    const sheet = document.createElement("section");
    sheet.textContent = n + "쪽 " + "읽기 화면 ".repeat(400);
    element.append(sheet);
    return sheet;
  });
  return { element, pages, numbers: [3, 4, 1, 2, 3], missing: window.formulas ? { equation: 3 } : {}, destroy() { window.destroyed = (window.destroyed ?? 0) + 1; } };
}`;

(async () => {
  const [samples, server] = await Promise.all([makeSamples(), serve()]);
  await Promise.all([chromium, webkit].map(async type => {
    const engine = type.name();
    const assert = (cond, msg) => { if (!cond) { console.error(`FAIL: ${engine}:`, msg); process.exitCode = 1; } else console.log(`ok - ${engine}: ${msg}`); };
    const browser = await type.launch();
    const { defaultBrowserType, ...phone } = devices["iPhone 15"];
    const context = await browser.newContext({ ...phone, serviceWorkers: "block" });
    context.setDefaultTimeout(20000);
    await context.route(/\/src\/jhwp\/index\.js/, route => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    const page = await context.newPage();
    const errors = [];
    const wasm = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("request", r => /\.wasm/.test(r.url()) && wasm.push(r.url()));
    const even = samples.hwpx.length % 2 ? Buffer.concat([samples.hwpx, Buffer.alloc(1)]) : samples.hwpx;
    const pick = (name, buffer) => page.setInputFiles("#fileInput", { name, mimeType: "application/octet-stream", buffer });
    const original = () => page.waitForSelector(".page svg", { timeout: 60000 });

    await page.goto(server.url);
    await pick("신청서.hwpx", even);
    await page.waitForSelector("#reading:not([hidden])");
    assert(await page.textContent("#docName") === "신청서.hwpx" && await page.isVisible("#originalBtn") && !await page.isVisible("#readingBtn") && !await page.isVisible("#zoomIn") && !await page.isVisible("#empty"), "a document jhwp opens is shown for reading");
    assert(await page.evaluate(() => document.getElementById("viewer").scrollWidth <= innerWidth) && !wasm.length, "it fits the width and downloads no WASM");
    const label = () => page.textContent("#pageLabel");
    assert(await label() === "3쪽 · 1 / 5", `the page is shown, with the printed number if it differs (${await label()})`);
    await page.tap("#pageLabel");
    await page.fill("#pageInput", "9");
    await page.tap("#pageForm .primary");
    assert(await page.isVisible("#pageError"), "a page that is not there is refused");
    await page.fill("#pageInput", "3");
    await page.tap("#pageForm .primary");
    await page.waitForFunction(() => document.getElementById("pageLabel").textContent === "3쪽 · 5 / 5");
    assert(!await page.isVisible("#pageDialog"), "a number used twice means the one in the longer run");
    await page.tap("#pageLabel");
    await page.fill("#pageInput", "4");
    await page.tap("#pageForm .primary");
    await page.waitForFunction(() => document.getElementById("pageLabel").textContent === "4쪽 · 2 / 5");
    await page.tap("#originalBtn");
    await original();
    await page.waitForFunction(() => document.getElementById("pageLabel").textContent.startsWith("2 /"));
    assert(await page.isVisible("#readingBtn") && await page.isVisible("#zoomIn"), "the original look opens at the page being read");
    await page.tap("#readingBtn");
    await page.waitForFunction(() => !document.getElementById("reading").hidden && document.getElementById("pageLabel").textContent === "4쪽 · 2 / 5");
    assert(true, "and back again");
    await page.evaluate(() => { window.destroyed = 0; });
    await page.tap("#originalBtn");
    await original();
    assert(await page.isVisible("#viewerTools") && !await page.isVisible("#reading") && !await page.isVisible("#originalBtn") && await page.evaluate(() => window.destroyed) === 1 && wasm.length === 1, "the original look replaces it and then downloads the engine");
    await page.tap("#closeDocBtn");

    await pick("고장.hwpx", Buffer.concat([even, Buffer.alloc(1)]));
    await page.waitForSelector("#tryOriginalBtn:not([hidden])");
    assert((await page.textContent("#message")).startsWith("이 문서는 읽을 수 없습니다.") && await page.isVisible("#empty"), "a document jhwp cannot open says why and offers the original look");
    await page.tap("#tryOriginalBtn");
    await original();
    assert(await page.textContent("#docName") === "고장.hwpx" && !await page.isVisible("#tryOriginalBtn"), "the offer opens it");
    await page.tap("#closeDocBtn");

    await pick("신청서.hwp", samples.hwp);
    await original();
    assert(!await page.isVisible("#originalBtn"), "a format jhwp does not handle goes straight to the engine");
    await page.tap("#closeDocBtn");
    await pick("신청서.hwpx", even);
    await page.waitForSelector("#reading:not([hidden])");
    await page.tap("#closeDocBtn");
    assert(await page.isVisible("#empty") && !await page.isVisible("#originalBtn") && await page.evaluate(() => !document.getElementById("readingBody").firstChild), "closing leaves nothing behind");
    await page.evaluate(() => { window.formulas = true; });
    await pick("시험지.hwpx", even);
    await page.waitForSelector("#reading:not([hidden])");
    assert((await page.textContent("#readingNoticeText")).includes("수식 3개") && await page.isVisible("#noticeBtn"), "formulas: the original look is offered at the top");
    await page.tap("#noticeBtn");
    await original();
    await page.tap("#closeDocBtn");
    await page.evaluate(() => { window.quiet = true; });
    await pick("암호.hwpx", even);
    await original();
    assert(!await page.isVisible("#originalBtn") && !await page.isVisible("#reading"), "what jhwp hands off opens in the engine without a question");
    assert(!errors.length, `no console errors ${errors.join(" | ")}`);
    await browser.close();
  }));
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
