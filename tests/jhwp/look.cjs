// How close the reading view comes to the look of a document: a made-up form with a title
// between lines, serif text, a table, a memo. Also the serif font, downloaded when a document wants it.
const { chromium, webkit, devices } = require("playwright");
const { serve } = require("../server.cjs");
const { form } = require("./form.cjs");

(async () => {
  const server = await serve();
  await Promise.all([chromium, webkit].map(async type => {
    const engine = type.name();
    const assert = (cond, msg) => { if (!cond) { console.error(`FAIL: ${engine}:`, msg); process.exitCode = 1; } else console.log(`ok - ${engine}: ${msg}`); };
    const browser = await type.launch();
    const { defaultBrowserType, ...phone } = devices["iPhone 15"];
    const context = await browser.newContext({ ...phone, viewport: { width: 390, height: 760 }, serviceWorkers: engine === "webkit" ? "block" : "allow" }); // Playwright cannot hold back what a service worker asks for in WebKit
    context.setDefaultTimeout(20000);
    const page = await context.newPage();
    const errors = [], fonts = [];
    // Like a phone, which has no Korean serif, even where this computer has one.
    await page.addInitScript(() => { CanvasRenderingContext2D.prototype.measureText = () => ({ width: 1 }); });
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("request", r => /myeongjo/.test(r.url()) && fonts.push(r.url()));
    const open = async () => {
      await page.goto(server.url);
      await page.setInputFiles("#fileInput", { name: "form.hwpx", mimeType: "application/octet-stream", buffer: form() });
      await page.waitForSelector("#reading:not([hidden])");
    };
    let blocked = true;
    await context.route(/myeongjo/, route => (blocked ? route.abort() : route.continue()));
    await open();
    const is = await page.evaluate(() => {
      const all = s => [...document.querySelectorAll(s)];
      const look = el => getComputedStyle(el);
      const line = text => all(".jhwp-p").find(x => x.textContent.includes(text));
      const lines = el => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map(x => Math.round(x.bottom / 12))).size; };
      const title = line("구매 요청서"), box = title.closest(".jhwp-box"), budget = line("(예산)");
      const scroller = all(".jhwp-scroll")[0], rows = [...scroller.querySelectorAll("tr")];
      return {
        box: ["borderTopWidth", "borderBottomWidth", "borderLeftWidth"].map(k => parseFloat(look(box)[k])), color: look(box).borderTopColor,
        title: lines(title), ratio: parseFloat(look(title.querySelector("span, b")).fontSize) / parseFloat(look(budget).fontSize), bold: look(title.querySelector("b") ?? title).fontWeight,
        serif: !!budget.closest(".jhwp-serif"), sans: !!title.querySelector(".jhwp-sans"),
        slanted: [...budget.querySelectorAll("*")].filter(x => look(x).fontStyle === "italic").length,
        table: [scroller.scrollWidth - scroller.clientWidth, look(scroller.firstChild).fontSize, rows.at(-1).offsetHeight / rows[1].offsetHeight, look(rows[0].cells[0]).backgroundColor],
        fits: document.getElementById("viewer").scrollWidth <= innerWidth,
      };
    });
    assert(is.box[0] >= 1 && is.box[1] >= 1 && is.box[2] === 0 && is.color === "rgb(31, 56, 100)", `the title stands between the two lines of the document (${is.box})`);
    assert(is.title === 1 && is.ratio > 1.05 && is.ratio < 1.6 && +is.bold >= 700, `the title is bold, larger and on one line (${is.title}, ${is.ratio.toFixed(2)})`);
    assert(is.serif && is.sans, "serif and gothic text are told apart");
    assert(!is.slanted, "brackets in Hangul text are not slanted alone");
    assert(is.table[0] <= 0 && parseFloat(is.table[1]) >= 12 && is.table[2] > .6 && is.table[3] !== "rgba(0, 0, 0, 0)" && is.fits, `six columns fit, empty rows keep their height (${is.table})`);

    const memo = await page.evaluate(() => ({ mark: document.querySelector(".jhwp-p .jhwp-memo-mark")?.textContent, said: document.querySelector(".jhwp-page:last-child .jhwp-memos")?.textContent }));
    assert(memo.mark === "메모1" && memo.said === "메모1목적을 한 줄로 줄일 수 있는지 확인해 주세요.검토자 · 2027. 1. 3.", `a memo stands under its sheet, with its author and day (${memo.said})`);
    const focus = () => page.evaluate(() => { const el = document.activeElement, r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && el.className; });
    await page.tap(".jhwp-memo-mark");
    const there = await focus();
    await page.tap(".jhwp-memo-number");
    assert(there === "jhwp-memo-number" && await focus() === "jhwp-memo-mark", "the mark leads to the memo and back");

    // The first try fails below; the page is read in gothic letters until the second.
    await page.waitForSelector("#fontBtn:not([hidden])");
    assert(await page.evaluate(() => !document.querySelector(".with-serif")), "without the serif font the document is read and a button offers to try again");
    blocked = false;
    const place = () => page.evaluate(() => { const top = document.getElementById("viewer").getBoundingClientRect().top; return [...document.querySelectorAll(".jhwp-table tr")].at(-1).getBoundingClientRect().top - top; });
    await page.evaluate(() => { const v = document.getElementById("viewer"); v.style.maxHeight = "260px"; v.scrollTop += [...document.querySelectorAll(".jhwp-table tr")].at(-1).getBoundingClientRect().top - v.getBoundingClientRect().top; });
    const before = await place();
    fonts.length = 0;
    await page.tap("#fontBtn");
    await page.waitForSelector(".with-serif");
    const moved = Math.abs(await place() - before);
    assert(moved < 3, `what is being read stays in place when the letters change (${moved}px)`);
    assert(!await page.isVisible("#fontBtn") && fonts.length === 2 && fonts.every(url => url.startsWith(server.url)), `the whole font comes from this site, once (${fonts.length})`);
    if (engine === "chromium") {
      await page.waitForFunction(async () => (await (await caches.open("hwp-viewer")).keys()).filter(k => k.url.includes("myeongjo")).length === 2);
      await open();
      await page.waitForFunction(() => document.getElementById("reading").classList.contains("with-serif"));
      assert(!await page.isVisible("#fontBtn"), "the next time it comes by itself");
    }
    const real = errors.filter(text => !/ERR_FAILED|myeongjo|Blocked by|access control|Failed to load resource/i.test(text)); // the blocked font
    assert(!real.length, `no console errors ${real.join(" | ")}`);
    await browser.close();
  }));

  // A table too wide to read says that there is more, until its end is reached.
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 200, height: 700 } });
  await page.goto(server.url);
  await page.setInputFiles("#fileInput", { name: "form.hwpx", mimeType: "application/octet-stream", buffer: form() });
  const more = state => page.waitForSelector(`.jhwp-wide${state ? ".jhwp-more" : ":not(.jhwp-more)"}`, { timeout: 10000 }).then(() => true, () => false);
  const first = await more(true);
  await page.evaluate(() => { const s = document.querySelector(".jhwp-scroll"); s.scrollLeft = s.scrollWidth; });
  const ok = first && await more(false) && await page.evaluate(() => document.getElementById("viewer").scrollWidth <= innerWidth);
  if (!ok) { console.error("FAIL: a wide table shows that there is more"); process.exitCode = 1; } else console.log("ok - a wide table shows that there is more, until its end");
  await browser.close();
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
