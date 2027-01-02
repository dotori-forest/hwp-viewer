// How close the reading view comes to the look of a document: a made-up form with a title
// between lines, serif text, a table, a memo. Also the serif font, downloaded when a document wants it.
const { chromium, webkit, devices } = require("playwright");
const { serve, readLarge } = require("../server.cjs");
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
      await page.setInputFiles("#fileInput", { name: "form.hwpx", mimeType: "application/octet-stream", buffer: form({ empty: 9 }) });
      if (!under) {
        await page.waitForSelector(".page-memos", { timeout: 60000 });
        under = await page.evaluate(() => { const m = document.querySelector(".page-memos"); return [m.previousElementSibling.dataset.index, m.textContent, m.querySelectorAll("button").length]; });
      }
      await readLarge(page);
      await page.waitForSelector("#reading:not([hidden])");
    };
    let blocked = true, under = null;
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
        box: ["borderTopWidth", "borderBottomWidth", "borderLeftWidth"].map(k => parseFloat(look(box)[k])), color: look(box).borderTopColor, thick: parseFloat(look(box).borderTopWidth) / parseFloat(look(box).fontSize), thin: parseFloat(look(all(".jhwp-table td")[7]).borderTopWidth),
        ink: [look(budget).color, look(all(".jhwp-table td")[7]).color],
        title: lines(title), ratio: parseFloat(look(title.querySelector("span, b")).fontSize) / parseFloat(look(budget).fontSize), bold: look(title.querySelector("b") ?? title).fontWeight,
        serif: !!budget.closest(".jhwp-serif"), sans: !!title.querySelector(".jhwp-sans"),
        slanted: [...budget.querySelectorAll("*")].filter(x => look(x).fontStyle === "italic").length,
        table: [scroller.scrollWidth - scroller.clientWidth, look(scroller.firstChild).fontSize, rows.at(-1).offsetHeight / parseFloat(look(scroller.firstChild).fontSize), look(rows[0].cells[0]).backgroundColor],
        // In letters: a row of one line, one of two lines, and the step from line to line.
        cells: [1, 2].map(r => rows[r].offsetHeight / parseFloat(look(scroller.firstChild).fontSize)),
        step: (() => { const r = document.createRange(); r.selectNodeContents(rows[2].cells[5]); const tops = [...r.getClientRects()].map(x => x.top + x.height / 2); return (Math.max(...tops) - Math.min(...tops)) / parseFloat(look(scroller.firstChild).fontSize); })(),
        fits: document.getElementById("viewer").scrollWidth <= innerWidth,
      };
    });
    assert(is.box[0] >= 1 && is.box[1] >= 1 && is.box[2] === 0 && is.color === "rgb(31, 56, 100)", `the title stands between the two lines of the document (${is.box})`);
    assert(Math.abs(is.thick - .186) < .03 && is.thin >= 1 && is.box[0] > is.thin * 2, `lines are as thick next to the letters as on paper, .186, and the thin ones thinner (${is.thick.toFixed(3)}, ${is.box[0]}px and ${is.thin}px)`);
    assert(is.ink.every(c => c === "rgb(0, 0, 0)"), `the letters are black (${is.ink})`);
    assert(is.title === 1 && is.ratio > 1.05 && is.ratio < 1.6 && +is.bold >= 700, `the title is bold, larger and on one line (${is.title}, ${is.ratio.toFixed(2)})`);
    assert(is.serif && is.sans, "serif and gothic text are told apart");
    assert(!is.slanted, "brackets in Hangul text are not slanted alone");
    assert(is.table[0] <= 0 && parseFloat(is.table[1]) >= 12 && is.table[2] > 1.2 && is.table[3] !== "rgba(0, 0, 0, 0)" && is.fits, `six columns fit, empty rows keep their height (${is.table})`);

    assert(is.cells[0] < 1.75 && is.cells[1] > 2.9 && is.cells[1] < 3.3 && is.step > 1.5, `a cell has no extra space above its first and below its last line, and keeps it between them (${is.cells.map(x => x.toFixed(2))} letters, ${is.step.toFixed(2)} a line)`);

    // Counted in the picture of the screen: WebKit says a line has a width and may draw none.
    const grid = await page.evaluateHandle(() => document.querySelector(".jhwp-table"));
    const shot = (await grid.screenshot()).toString("base64");
    const drawn = await grid.evaluate(async (table, shot) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      const context = canvas.getContext("2d");
      context.drawImage(img, 0, 0);
      const box = table.getBoundingClientRect(), last = table.rows[table.rows.length - 1].getBoundingClientRect(), cell = table.rows[0].cells[1].getBoundingClientRect();
      const scale = img.width / box.width;
      const count = (x, y, w, h) => {
        const { data } = context.getImageData(Math.round(x * scale), Math.round(y * scale), Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
        let lines = 0, dark = false;
        for (let i = 0; i < data.length; i += 4) { const now = data[i] < 130; if (now && !dark) lines++; dark = now; }
        return lines;
      };
      const empty = table.rows[3].getBoundingClientRect();
      return { across: count(0, last.top + last.height / 2 - box.top, box.width, 0), down: count(cell.left + 6 - box.left, empty.top + 5 - box.top, 0, box.bottom - empty.top - 5), shape: box.height / box.width };
    }, shot);
    assert(drawn.across >= 6 && drawn.down >= 8, `the thin lines between cells are really drawn on a phone (${drawn.across} across, ${drawn.down} down)`);
    assert(drawn.shape < .7, `a table with empty rows is not drawn out (${drawn.shape.toFixed(2)} of its width, .47 on paper)`);

    assert(under.join("|") === "0|메모1○ (목적)목적을 한 줄로 줄일 수 있는지 확인해 주세요.검토자 · 2027. 1. 3.|0", `in the original look the memo stands under its page, after the words it is about (${under.join("|")})`);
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
    const real = errors.filter(text => !/ERR_FAILED|network error occurred|myeongjo|Blocked by|access control|Failed to load resource/i.test(text)); // the blocked font
    assert(!real.length, `no console errors ${real.join(" | ")}`);
    await browser.close();
  }));

  // A table too wide to read says that there is more, until its end is reached.
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 200, height: 700 } });
  await page.goto(server.url);
  await page.setInputFiles("#fileInput", { name: "form.hwpx", mimeType: "application/octet-stream", buffer: form() });
  await readLarge(page);
  const more = state => page.waitForSelector(`.jhwp-wide${state ? ".jhwp-more" : ":not(.jhwp-more)"}`, { timeout: 10000 }).then(() => true, () => false);
  const first = await more(true);
  await page.evaluate(() => { const s = document.querySelector(".jhwp-scroll"); s.scrollLeft = s.scrollWidth; });
  const ok = first && await more(false) && await page.evaluate(() => document.getElementById("viewer").scrollWidth <= innerWidth);
  if (!ok) { console.error("FAIL: a wide table shows that there is more"); process.exitCode = 1; } else console.log("ok - a wide table shows that there is more, until its end");
  await browser.close();
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
