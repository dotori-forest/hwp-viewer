// Documents made to be awkward or hostile, and what is left on the screen after a failure,
// with the real engines. Everything is made up here. SITE_DIR=<dir> checks another build.
const { chromium, webkit, devices } = require("playwright");
const { serve, readLarge } = require("./server.cjs");
const { makeSamples } = require("./samples.cjs");
const { wrap, header, parts: { p, run, t, table, cell, memo, page: paper } } = require("./jhwp/form.cjs");

const first = text => p(run(paper) + run(t(text)));
const next = inner => p(inner).replace('pageBreak="0"', 'pageBreak="1"');
const note = (words, text) => run(memo(words, text, "검토자", "2027-01-03"));
// 60 pages without line positions: memos far from the start, in a table, at words that
// are on several pages, at words no one can place, and two on a page.
const PAGES = 60;
const TWICE = "담당자 확인 사항";
const long = wrap(Array.from({ length: PAGES }, (_, i) => {
  const text = `${i + 1}번째 쪽의 글`;
  const start = i ? next(run(t(text))) : first(text);
  const extra = {
    1: p(note("처음 쪽 가까이", "메모-2")),
    2: p(run(t(TWICE))),
    30: p(note(TWICE, "메모-31")),
    43: p(note("마흔네 번째 쪽의 말", "메모-44")) + p(note("같은 쪽의 다른 말", "메모-44나")),
    50: p(run(t(TWICE))),
    54: p(run(table(2, [cell(0, 0, 20000, 2000, p(run(t("칸 하나"))), 3) + cell(0, 1, 20000, 2000, p(note("쉰다섯 번째 쪽 칸", "메모-55")), 3)], 2000))),
    57: p(note("", "메모-없음")),
  }[i] ?? "";
  return start + extra;
}).join(""));

const numbered = level => header.replace('<hh:heading type="NONE" idRef="0" level="0"/>', `<hh:heading type="NUMBER" idRef="1" level="${level}"/>`);
const lists = (start, level, format) => `<hh:numberings itemCnt="1"><hh:numbering id="1" start="0"><hh:paraHead start="${start}" level="${level}" numFormat="${format}">^${Math.min(9, level)}.</hh:paraHead></hh:numbering></hh:numberings><hh:paraProperties`;
const withList = (start, level, format) => numbered(level - 1).replace("<hh:paraProperties", lists(start, level, format));
const big = (at, span) => p(run(table(2, [cell(0, 0, 9000, 900, p(run(t("가"))), 3), cell(0, 1, 9000, 900, p(run(t("나"))), 3).replace(/<hp:cellAddr.*?\/><hp:cellSpan.*?\/>/, `<hp:cellAddr ${at}/><hp:cellSpan ${span}/>`)], 900)));
const around = first("첫 줄") + p(note("메모 있는 말", "메모"));
const HOSTILE = {
  "a list that starts at two trillion (Roman)": wrap(around, { head: withList(2e12, 1, "ROMAN_CAPITAL") }),
  "a list that starts at two trillion (letters)": wrap(around, { head: withList(2e12, 1, "LATIN_SMALL") }),
  "a list four billion levels deep": wrap(around, { head: withList(1, 4e9, "DIGIT") }),
  "a cell in column 50,000,000": wrap(around + big('colAddr="50000000" rowAddr="0"', 'colSpan="1" rowSpan="1"')),
  "a cell 400,000,000 columns wide": wrap(around + big('colAddr="1" rowAddr="0"', 'colSpan="400000000" rowSpan="1"')),
  "a cell in row 50,000,000": wrap(around + big('colAddr="1" rowAddr="50000000"', 'colSpan="1" rowSpan="1"').replace('rowCnt="2"', 'rowCnt="60000000"')),
  "300 MB of blanks": wrap(around, { files: { "Contents/section1.xml": Buffer.alloc(300 << 20, 32) } }),
};

(async () => {
  const [samples, server] = await Promise.all([makeSamples(), serve()]);
  const engines = [chromium, webkit].filter(type => !process.argv[2] || process.argv[2] === type.name());
  await Promise.all(engines.map(async type => {
    const engine = type.name();
    const assert = (cond, msg) => { if (!cond) { console.error(`FAIL: ${engine}:`, msg); process.exitCode = 1; } else console.log(`ok - ${engine}: ${msg}`); };
    const browser = await type.launch();
    const { defaultBrowserType, ...phone } = devices["iPhone 15"];
    const fresh = async (options = { serviceWorkers: "block" }) => {
      const context = await browser.newContext({ ...phone, ...options });
      context.setDefaultTimeout(30000);
      const page = await context.newPage();
      page.outside = [];
      page.on("request", r => !r.url().startsWith(server.url) && !/^(data|blob):/.test(r.url()) && page.outside.push(r.url()));
      await page.goto(server.url);
      return page;
    };
    const pick = (page, name, buffer) => page.setInputFiles("#fileInput", { name, mimeType: "application/octet-stream", buffer });
    const ready = page => page.waitForFunction(() => document.getElementById("busy").hidden);
    const opened = async (page, name) => {
      await page.waitForFunction(n => !document.getElementById("docChip").hidden && document.getElementById("docName").textContent === n && document.querySelector(".page svg"), name);
      await ready(page);
    };

    const memos = async () => {
      const page = await fresh();
      await page.evaluate(() => { // what comes first
        window.seen = [];
        new MutationObserver(() => { const has = s => !!document.querySelector(s); window.seen.push([has(".page"), has(".page-memos")]); }).observe(document.getElementById("pages"), { childList: true });
      });
      await pick(page, "긴 문서.hwpx", long);
      await opened(page, "긴 문서.hwpx");
      await page.waitForFunction(() => document.querySelectorAll(".jhwp-memo").length === 6);
      const where = await page.evaluate(() => [...document.querySelectorAll(".page-memos")].map(list => [list.previousElementSibling.dataset.index !== undefined && !list.querySelector("h2") ? Number(list.previousElementSibling.dataset.index) + 1 : list.querySelector("h2")?.textContent, [...list.querySelectorAll(".jhwp-memo")].map(m => m.textContent.match(/메모-(\d+나?|없음)/)[0]).join()]));
      const want = [[2, "메모-2"], [31, "메모-31"], [44, "메모-44,메모-44나"], [55, "메모-55"]];
      assert(JSON.stringify(where.slice(0, 4)) === JSON.stringify(want), `memos stand under their own pages, far away, in a table and at repeated words ${JSON.stringify(where)}`);
      assert((where[4]?.[0] === 58 || where[4]?.[0] === "쪽을 찾지 못한 메모") && where.length === 5, "one without words is under its page or at the end, never under another");
      assert(await page.evaluate(() => window.seen[0][0] && !window.seen[0][1]), "the document is shown before its memos");

      // Opened at a page further down: adding memos above it must not move it. The memos wait
      // until the place has been noted.
      await readLarge(page);
      await page.waitForSelector("#reading:not([hidden])");
      await page.evaluate(() => {
        window.at = [];
        const viewer = document.getElementById("viewer");
        new MutationObserver(() => {
          if (!document.querySelector(".page") || window.moved) return;
          window.moved = true;
          viewer.scrollTop = document.querySelector('.page[data-index="50"]').offsetTop - 100;
          window.at.push(document.querySelector('.page[data-index="50"]').getBoundingClientRect().top);
        }).observe(document.getElementById("pages"), { childList: true });
      });
      await page.tap("#originalBtn");
      await opened(page, "긴 문서.hwpx");
      await page.waitForFunction(() => document.querySelectorAll(".jhwp-memo").length === 6);
      const drift = await page.evaluate(() => document.querySelector('.page[data-index="50"]').getBoundingClientRect().top - window.at[0]);
      assert(Math.abs(drift) <= 1.5, `what is being read stays where it is when memos are added (${drift})`);

      // Another document before the memos are there
      await page.tap("#closeDocBtn");
      await pick(page, "긴 문서.hwpx", long);
      await page.waitForSelector(".page svg");
      await ready(page);
      await pick(page, "신청서.hwpx", samples.hwpx);
      await opened(page, "신청서.hwpx");
      await page.waitForTimeout(2500);
      assert(!await page.locator(".jhwp-memo").count(), "memos never end up in another document");
      assert(!page.outside.length, "nothing is asked of another site");
    };

    const hostile = async entries => {
      for (const [what, bytes] of entries) {
        const page = await fresh();
        const began = Date.now();
        // A frozen page answers nothing, so everything here has a time limit.
        const alive = await Promise.race([(async () => {
          await pick(page, "문서.hwpx", bytes);
          await page.waitForFunction(() => document.getElementById("busy").hidden && (document.querySelector(".page, .jhwp-page, #readingBody > *") || document.getElementById("message").textContent));
          await page.waitForTimeout(300);
          if (await page.isVisible("#readingBtn")) {
            await page.tap("#readingBtn");
            await page.waitForTimeout(100);
            await ready(page);
          }
          return page.evaluate(() => true);
        })().catch(error => String(error).slice(0, 200)), new Promise(resolve => setTimeout(resolve, 25000, "no answer"))]);
        assert(alive === true, `${what} does not freeze the page (${alive === true ? `${Date.now() - began} ms` : alive})`);
        await Promise.race([page.context().close(), new Promise(resolve => setTimeout(resolve, 2000))]);
      }
    };

    const failures = async () => {
      const page = await fresh();
      const toast = () => page.waitForSelector("#toast:not([hidden])").then(() => page.textContent("#toast"));
      const intact = () => page.evaluate(() => document.getElementById("docName").textContent === "신청서.hwpx" && !!document.querySelector(".page svg") && !document.getElementById("readingBtn").hidden);
      await pick(page, "신청서.hwpx", samples.hwpx);
      await opened(page, "신청서.hwpx");
      await pick(page, "암호.hwp", samples.lockedHwp);
      await page.waitForSelector("#password-dialog[open]");
      await page.click("#password-cancel");
      await ready(page);
      assert(await intact(), "cancelling the password of another document leaves the one that is open as it was");
      await pick(page, "사진.hwp", Buffer.from("not a document"));
      await toast();
      await ready(page);
      assert(await intact(), "so does a file that cannot be opened");
      await readLarge(page);
      assert(await page.isVisible("#reading"), "and its large letters still open");
      await page.tap("#originalBtn");
      await opened(page, "신청서.hwpx");

      // A crash inside the engine, made by hand
      const crash = () => page.evaluate(async () => {
        const address = performance.getEntriesByType("resource").map(e => e.name).findLast(name => /rhwp\.js/.test(name));
        const { HwpDocument } = await import(address);
        HwpDocument.prototype.getPageInfo = () => { throw new WebAssembly.RuntimeError("unreachable"); };
        HwpDocument.prototype.free = () => { throw new Error("attempted to take ownership of Rust value while it was borrowed"); };
      });
      await crash();
      await pick(page, "다른 것.hwp", samples.hwp);
      assert((await toast()).includes("그릴 수 없습니다"), "a crash of the engine is reported");
      await ready(page);
      assert(await intact(), "what was open stays");
      await pick(page, "그다음.hwp", samples.hwp);
      await opened(page, "그다음.hwp").catch(() => {});
      assert(await page.textContent("#docName") === "그다음.hwp" && await page.locator(".page").count() === 12, "the next document opens with a new engine");
      await page.tap("#closeDocBtn");
      assert(await page.isVisible("#empty") && !await page.locator(".page").count(), "and closes");
      assert(!page.outside.length, "nothing is asked of another site");
    };

    const filter = async () => {
      const page = await fresh();
      const result = await page.evaluate(async () => {
        const address = performance.getEntriesByType("resource").map(e => e.name).find(name => /safeSvg\.js/.test(name));
        const { safeSvg } = await import(address);
        const clean = inner => new XMLSerializer().serializeToString(safeSvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:h="http://www.w3.org/1999/xhtml" width="10" height="10">${inner}</svg>`, "p0-"));
        const bad = ['<h:meta http-equiv="refresh" content="0;url=https://example.com/"/>', '<h:img src="https://example.com/x"/>', "<script>1</script>", "<foreignObject/>", '<animate attributeName="x"/>', '<image href="https://example.com/x.png"/>',
          '<rect onclick="1" fill="url(https://example.com/a)"/>', '<use href="https://example.com/a#b"/>', "<style>@import 'https://example.com/a'; rect{fill:red}</style>", '<style>@font-face{font-family:a;src:url("https://example.com/f")}</style>',
          '<g style="background:url(https://example.com/a)"/>', '<h:link rel="stylesheet" href="https://example.com/a"/>', '<h:base href="https://example.com/"/>'].map(clean);
        const good = clean('<defs><clipPath id="c"><rect width="1" height="1"/></clipPath></defs><a href="https://example.com/"><g clip-path="url(#c)" style="image-rendering:pixelated"><text x="1" font-size="3" xml:space="preserve">글</text></g></a><image href="data:image/png;base64,AA=="/><style>@font-face { font-family: "내장"; src: url("data:font/ttf;base64,AA==") format("truetype"); }</style>');
        return { bad, good };
      });
      const left = result.bad.filter(s => /example\.com|onclick|meta|script|foreign|animate|style>.*rect/.test(s));
      assert(!left.length, `only what pages are drawn with passes ${left.join("\n")}`);
      const kept = ['id="p0-c"', "url(#p0-c)", "image-rendering:pixelated", 'font-size="3"', "preserve", "글", "data:image/png", "data:font/ttf"].filter(s => !result.good.includes(s));
      assert(!kept.length && !result.good.includes("example.com"), `and that is left as it was ${kept.join()}`);
    };

    const offline = async () => { // the kept files serve for a second engine, too
      const page = await fresh({});
      await pick(page, "가.hwp", samples.hwp);
      await opened(page, "가.hwp");
      await page.waitForFunction(async () => { for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) if (/\.wasm/.test(r.url)) return true; return false; });
      await page.reload();
      await page.context().setOffline(true);
      const loaded = await page.evaluate(async () => { const address = (await (await caches.open("hwp-viewer")).keys()).map(r => r.url).find(url => /rhwp\.js/.test(url)); return !!(await import(`${address}#1`)).HwpDocument; }).catch(String);
      assert(loaded === true, `a new engine can be had offline ${loaded}`);
    };

    const all = Object.entries(HOSTILE);
    const jobs = { memos, failures, filter, ...(engine === "chromium" && { offline }), one: () => hostile(all.filter((_, i) => i % 2)), two: () => hostile(all.filter((_, i) => !(i % 2))) };
    await Promise.all(Object.entries(jobs).filter(([name]) => !process.env.ONLY || process.env.ONLY.split(",").includes(name)).map(([name, job]) => job().catch(error => assert(false, `${name}: ${error}`))));
    await Promise.race([browser.close(), new Promise(resolve => setTimeout(resolve, 3000))]);
  }));
  server.close();
  process.exit();
})().catch(error => { console.error(error); process.exit(1); });
