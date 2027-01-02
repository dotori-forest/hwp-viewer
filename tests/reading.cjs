// How the viewer and jhwp work together, with a stand-in for jhwp so that failures can
// be made at will: the original look first, memos under its pages, large letters on demand,
// and what a failure offers.
const { chromium, webkit, devices } = require("playwright");
const { serve } = require("./server.cjs");
const { makeSamples } = require("./samples.cjs");

const STAND_IN = `
export class JhwpError extends Error { handOff = false; }
export async function memos(bytes) {
  if (window.quiet) throw Object.assign(new JhwpError("암호"), { handOff: true });
  if (!window.memos) return null;
  const element = () => Object.assign(document.createElement("p"), { className: "jhwp-memo", textContent: "메모 글" });
  const text = window.memos.map(([, before]) => before).join("");
  return { text, pages: 12, memos: window.memos.map(([page, before]) => ({ page, start: text.indexOf(before), at: text.indexOf(before) + before.length, end: text.indexOf(before) + before.length, element: element() })) };
}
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

    const ready = () => page.waitForFunction(() => document.getElementById("busy").hidden);
    const label = () => page.textContent("#pageLabel");
    const readLarge = async () => { await page.tap("#readingBtn"); await page.waitForSelector("#reading:not([hidden])"); await ready(); };
    const PAGES = 12;

    await page.goto(server.url);
    await page.evaluate(() => { window.memos = [[0, "3쪽휴가신청서"], [4, "없는글"], [5, ""]]; });
    await pick("신청서.hwpx", even);
    await original();
    await ready();
    assert(await page.isVisible("#readingBtn") && await page.isVisible("#zoomIn") && !await page.isVisible("#originalBtn") && !await page.isVisible("#reading"), "a document opens in the original look, large letters one tap away");
    await page.waitForFunction(() => document.querySelectorAll(".page-memos").length === 3);
    const under = await page.evaluate(() => [...document.querySelectorAll(".page-memos")].map(m => [Number(m.previousElementSibling.dataset.index), m.children.length]));
    assert(JSON.stringify(under) === "[[2,1],[4,1],[5,1]]", `memos stand under the page that has their words, or where jhwp expects them ${JSON.stringify(under)}`);

    // Margins are cut off, but nothing that is in them
    const look = () => page.evaluate(() => { const p = document.querySelector(".page"), s = p.querySelector("svg"), [x, y, w, h] = s.getAttribute("viewBox").split(" ").map(Number); const r = p.getBoundingClientRect(); return { cut: w < s.getAttribute("width") * .97, ratio: r.height / r.width, zoom: document.getElementById("zoomLabel").textContent, inside: [...s.querySelectorAll("text")].every(t => { const b = t.getBoundingClientRect(); return b.left > r.left - 1 && b.right < r.right + 1; }) }; });
    const fit = await look();
    assert(fit.cut && fit.inside && fit.zoom === "100%", `the text fills the width, its margins cut off ${JSON.stringify(fit)}`);
    await page.tap("#zoomOut");
    const whole = await look();
    assert(!whole.cut && Math.abs(whole.ratio - 297 / 210) < .02 && whole.zoom === "쪽 전체" && await page.isDisabled("#zoomOut"), `one step back shows the whole page ${JSON.stringify(whole)}`);
    await page.tap("#zoomIn");

    // A double tap comes closer to the spot, and goes back
    const spot = () => page.evaluate(() => { const s = document.elementsFromPoint(250, 300).map(e => e.closest(".page")).find(Boolean).querySelector("svg"), q = new DOMPoint(250, 300).matrixTransform(s.getScreenCTM().inverse()); return [q.x, q.y]; });
    const twice = async (pause = 0) => { await page.touchscreen.tap(250, 300); await page.waitForTimeout(pause); await page.touchscreen.tap(250, 300); };
    const zoom = () => page.textContent("#zoomLabel");
    const was = await spot();
    await twice();
    const now = await spot();
    assert(await zoom() === "200%" && Math.hypot(now[0] - was[0], now[1] - was[1]) < 3, `a double tap enlarges the spot under the finger (${now} from ${was})`);
    await page.evaluate(() => document.querySelector(".page-memos").scrollIntoView());
    await page.waitForTimeout(100);
    const memo = await page.evaluate(() => { document.getElementById("viewer").scrollLeft = 200; const r = document.querySelector(".page-memos").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });
    assert(memo, "memos stay as wide as the screen when the page is enlarged");
    await page.evaluate(() => document.getElementById("viewer").scrollTo(0, 0));
    await twice();
    assert(await zoom() === "100%", "another goes back");
    await twice(600);
    assert(await zoom() === "100%", "two slow taps do nothing");

    await readLarge();
    assert(await page.textContent("#docName") === "신청서.hwpx" && await page.isVisible("#originalBtn") && !await page.isVisible("#readingBtn") && !await page.isVisible("#zoomIn") && !await page.locator(".page, .page-memos").count(), "large letters replace it");
    assert(await page.evaluate(() => document.getElementById("viewer").scrollWidth <= innerWidth), "they fit the width");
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
    await page.evaluate(() => { window.destroyed = 0; });
    await page.tap("#originalBtn");
    await original();
    await page.waitForFunction(n => document.getElementById("pageLabel").textContent === `2 / ${n}`, PAGES);
    assert(await page.evaluate(() => window.destroyed) === 1 && !await page.isVisible("#reading"), "the original look opens at the page being read");
    await ready();
    await readLarge();
    await page.waitForFunction(() => document.getElementById("pageLabel").textContent === "4쪽 · 2 / 5");
    assert(wasm.length === 1, "and back again, with one download of the engine");
    await page.tap("#closeDocBtn");
    assert(await page.isVisible("#empty") && !await page.isVisible("#originalBtn") && !await page.isVisible("#readingBtn") && await page.evaluate(() => !document.getElementById("readingBody").firstChild), "closing leaves nothing behind");

    await pick("고장.hwpx", Buffer.concat([even, Buffer.alloc(1)]));
    await original();
    await ready();
    await page.tap("#readingBtn");
    await page.waitForSelector("#toast:not([hidden])");
    await ready();
    assert((await page.textContent("#toast")) === "크게 읽기로 열지 못했습니다. 이 문서는 읽을 수 없습니다." && await page.isVisible(".page svg") && await page.isVisible("#readingBtn") && await page.textContent("#docName") === "고장.hwpx", "when large letters fail the original look stays, with the reason");
    await page.tap("#closeDocBtn");

    await pick("신청서.hwp", samples.hwp);
    await original();
    await ready();
    assert(!await page.isVisible("#readingBtn") && !await page.locator(".page-memos").count(), "a format jhwp does not handle has no large letters");
    await page.tap("#closeDocBtn");
    await page.evaluate(() => { window.formulas = true; });
    await pick("시험지.hwpx", even);
    await original();
    await ready();
    await readLarge();
    assert((await page.textContent("#readingNoticeText")).includes("수식 3개") && await page.isVisible("#noticeBtn"), "formulas: the original look is offered at the top");
    await page.tap("#noticeBtn");
    await original();
    await ready();
    await page.tap("#closeDocBtn");
    await page.evaluate(() => { window.quiet = true; });
    await pick("암호.hwpx", even);
    await original();
    await ready();
    await page.waitForSelector("#readingBtn", { state: "hidden" });
    assert(!await page.isVisible("#reading"), "what jhwp hands off has no large letters");
    assert(!errors.length, `no console errors ${errors.join(" | ")}`);

    // Without the engine, as on a first visit that loses the network
    await context.route(/\.wasm/, route => route.abort());
    await page.goto(server.url);
    await pick("신청서.hwpx", even);
    await page.waitForSelector("#reading:not([hidden])", { timeout: 60000 });
    await ready();
    assert((await page.textContent("#toast")).includes("크게 읽기로 열었습니다") && await page.isVisible("#originalBtn"), "when the engine cannot be had the text can still be read");
    await browser.close();
  }));
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
