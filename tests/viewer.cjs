// Opens HWP and HWPX on an iPhone-sized screen in every way the page offers.
// --webkit runs the same checks in WebKit, the engine family of iPhone Safari.
// SITE_URL=<address> checks a deployed site instead of dist/site.
// SHOTS=<dir> also saves screenshots. REAL=<dir> also opens every document there.
const fs = require("fs");
const path = require("path");
const { chromium, webkit, devices } = require("playwright");
const { serve } = require("./server.cjs");
const { makeSamples, PAGES } = require("./samples.cjs");

const useWebkit = process.argv.includes("--webkit");
const engine = useWebkit ? "webkit" : "chromium";
function assert(cond, msg) { if (!cond) { console.error("FAIL:", msg); process.exitCode = 1; } else console.log(`ok - ${engine}: ${msg}`); }

(async () => {
  const [samples, server] = await Promise.all([makeSamples(), process.env.SITE_URL ? { url: process.env.SITE_URL, close() {} } : serve()]);
  const browser = await (useWebkit ? webkit : chromium).launch();
  const { defaultBrowserType, ...phone } = devices["iPhone 15"];
  const context = await browser.newContext(phone);
  context.setDefaultTimeout(15000);
  const page = await context.newPage();
  const errors = [];
  const outside = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  const engineRequests = [];
  page.on("request", r => /\.wasm|rhwp\.js|\.woff2/.test(r.url()) && engineRequests.push(r.url()));
  page.on("request", r => !r.url().startsWith(server.url) && !/^(data|blob):/.test(r.url()) && outside.push(r.url()));
  const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${engine}-${name}.png`) }); };

  // The system paste prompt cannot be automated, so readText is replaced.
  await page.addInitScript(() => {
    window.clip = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      readText: async () => { if (window.clip === null) throw new DOMException("denied", "NotAllowedError"); return window.clip; },
    } });
  });
  const setClip = text => page.evaluate(t => { window.clip = t; }, text);
  const paste = async text => { await setClip(text); await page.tap("#pasteBtn"); };
  const opened = (name, count = PAGES) => page.waitForFunction(([n, c]) => document.getElementById("docName").textContent === n
    && (c ? document.querySelectorAll(".page").length === c : true) && document.querySelector(".page svg") && document.getElementById("busy").hidden, [name, count], { timeout: 60000 });
  // HWPX can also be read in large letters. Leaves the original look.
  const readLarge = async name => {
    await page.tap("#readingBtn");
    await page.waitForFunction(n => document.getElementById("docName").textContent === n && !document.getElementById("reading").hidden && document.getElementById("busy").hidden, name, { timeout: 60000 });
    const view = await page.evaluate(() => { const v = document.getElementById("viewer"); return { text: document.getElementById("readingBody").textContent, fits: v.scrollWidth <= v.clientWidth }; });
    await shot(`read-${name}`);
    await page.tap("#originalBtn");
    await opened(name, 0);
    return view;
  };
  const close = () => page.tap("#closeDocBtn");
  const message = () => page.textContent("#message");

  await page.goto(server.url);
  await shot("start");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= screen.width), "start screen fits the width");
  await page.evaluate(() => navigator.serviceWorker?.ready.then(() => 1));
  await page.waitForTimeout(300);
  assert(!engineRequests.length, "the engine is not downloaded before a document needs it");

  for (const ext of ["hwp", "hwpx"]) {
    await page.setInputFiles("#fileInput", { name: `신청서.${ext}`, mimeType: "application/octet-stream", buffer: samples[ext] });
    await opened(`신청서.${ext}`);
    await shot(`fit-${ext}`);
    if (ext === "hwpx") {
      const view = await readLarge("신청서.hwpx");
      assert(view.text.includes("12쪽 휴가 신청서 — 신청인 홍길동") && view.fits, "hwpx: can be read in large letters at the width of the screen");
    }
    await page.tap("#zoomOut"); // the whole page
    const first = await page.locator(".page").first().evaluate(el => ({ text: el.textContent.replace(/\s/g, ""), ratio: el.offsetHeight / el.offsetWidth }));
    assert(first.text.includes("홍길동") && Math.abs(first.ratio - 297 / 210) < 0.02, `${ext}: chosen file is drawn on A4 pages`);
    await shot(ext);
    const button = await page.evaluate(() => { const b = document.getElementById("openBtn"), s = getComputedStyle(b), r = b.getBoundingClientRect(); return { size: Math.min(r.width, r.height), inside: r.right <= innerWidth, plain: s.borderTopWidth === "0px" && s.backgroundColor === "rgba(0, 0, 0, 0)" && s.boxShadow === "none", icon: b.querySelector("svg")?.dataset.lucide, text: b.textContent.trim(), label: b.ariaLabel }; });
    assert(button.size >= 44 && button.inside && button.plain && button.icon === "folder-open" && !button.text && button.label === "파일 열기", `${ext}: open button is a bare icon with a 44px touch area`);
    await close();

    await paste(samples[ext].toString("base64"));
    await opened(`문서.${ext}`);
    assert(true, `${ext}: opened from the clipboard`);
    await close();
  }

  await paste(`ihwp:휴가 신청서.hwp\n${samples.hwp.toString("base64").replace(/.{76}/g, "$&\r\n")}`);
  await opened("휴가 신청서.hwp");
  assert(true, "file name and line breaks from the shortcut");

  // Scrolling, drawing only nearby pages, ids and zoom
  await page.evaluate(() => document.querySelectorAll(".page")[11].scrollIntoView());
  await page.waitForFunction(() => document.querySelectorAll(".page")[11].querySelector("svg") && !document.querySelector(".page").firstChild);
  assert(await page.textContent("#pageLabel") === `${PAGES} / ${PAGES}`, "page number follows; far pages are emptied");
  assert(await page.evaluate(() => { const ids = [...document.querySelectorAll(".page [id]")].map(n => n.id); return ids.length === new Set(ids).size; }), "ids do not clash between pages");
  await page.evaluate(() => document.querySelectorAll(".page")[5].scrollIntoView({ block: "center" }));
  await page.waitForFunction(() => document.getElementById("pageLabel").textContent.startsWith("6 /"));
  await page.tap("#zoomIn");
  await page.tap("#zoomIn");
  const zoomed = await page.evaluate(() => { const v = document.getElementById("viewer"); return { wide: v.scrollWidth / v.clientWidth, body: document.documentElement.scrollWidth <= screen.width, label: document.getElementById("pageLabel").textContent, zoom: document.getElementById("zoomLabel").textContent }; });
  assert(Math.abs(zoomed.wide - 2) < 0.02 && zoomed.body && zoomed.label.startsWith("6 /") && zoomed.zoom === "200%", `zoom keeps the page in view and only the document scrolls sideways ${JSON.stringify(zoomed)}`);
  await shot("zoom");
  await close();

  // Passwords
  for (const [key, name] of [["lockedHwp", "문서.hwp"], ["lockedHwpx", "문서.hwpx"]]) {
    await paste(samples[key].toString("base64"));
    await page.waitForSelector("#password-dialog[open]");
    await page.fill("#password-input", "wrong");
    await page.tap("#password-submit");
    await page.waitForSelector("#password-error:not([hidden])");
    if (key === "lockedHwp") await shot("password");
    await page.fill("#password-input", "test1234");
    await page.tap("#password-submit");
    await opened(name);
    assert(true, `${key}: wrong password asks again, right one opens`);
    await close();
  }
  await paste(samples.lockedHwp.toString("base64"));
  await page.waitForSelector("#password-dialog[open]");
  await page.tap("#password-cancel");
  await page.waitForFunction(() => document.getElementById("busy").hidden && !document.getElementById("password-dialog").open);
  assert(await message() === "" && await page.isVisible("#pasteBtn"), "cancelling the password returns to the start screen");

  // Things that are not a document
  const fails = async (text, expected, label) => {
    await paste(text);
    await page.waitForFunction(t => document.getElementById("message").textContent.includes(t), expected);
    assert(true, label);
  };
  await fails("", "복사된 문서가 없습니다", "empty clipboard");
  await fails("그냥 복사한 글자입니다", "한글 문서가 아니거나", "ordinary text");
  await fails(Buffer.from("this is not a hangul document").toString("base64"), "한글 문서가 아닙니다", "other file type");
  for (const ext of ["hwp", "hwpx"]) await fails(samples[ext].subarray(0, samples[ext].length >> 1).toString("base64"), "중간에 잘렸습니다", `cut-off ${ext} suggests saving to Files`);
  await shot("error");

  // Clipboard button refused: the text box takes a paste event instead
  await setClip(null);
  await page.tap("#pasteBtn");
  await page.waitForSelector("#manualPaste:not([hidden])");
  await page.evaluate(text => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [], getData: () => text } });
    document.getElementById("manualText").dispatchEvent(event);
  }, samples.hwp.toString("base64"));
  await opened("문서.hwp");
  assert(true, "manual paste works when the button is refused");
  await close();

  // A document in the address is wiped, never opened, and the button is pointed out.
  const whole = `#d=${samples.hwp.toString("base64")}.`;
  const pointed = async label => {
    await page.waitForFunction(() => document.querySelector("#message.info")?.textContent.includes("복사된 문서 열기"));
    assert(page.url() === server.url && await page.isVisible("#pasteBtn") && !await page.locator(".page").count(), `address: ${label}`);
  };
  await page.goto("about:blank");
  await page.goto(server.url + whole);
  await pointed("wiped on loading");
  await shot("address");
  await paste(samples.hwp.toString("base64"));
  await opened("문서.hwp");
  assert(!await page.locator("#message.info").count(), "address: the button then opens the document");
  await page.evaluate(h => { location.hash = h; }, whole);
  await pointed("wiped in an open tab, open document closed");
  assert(/^버전 \d+\.\d+\.\d+$/.test((await page.textContent(".version")).trim()), "version is shown");

  if (process.env.REAL) {
    for (const file of fs.readdirSync(process.env.REAL).filter(f => /\.hwpx?$/.test(f) && !f.startsWith("locked"))) {
      await page.setInputFiles("#fileInput", path.join(process.env.REAL, file));
      await opened(file, 0);
      if (file.endsWith("x")) assert((await readLarge(file)).fits, `real document ${file} fits the width for reading`);
      const total = await page.locator(".page").count();
      for (const i of [total >> 1, total - 1]) {
        await page.evaluate(n => document.querySelectorAll(".page")[n].scrollIntoView(), i);
        await page.waitForFunction(n => document.querySelectorAll(".page")[n].querySelector("svg"), i);
      }
      await page.evaluate(() => document.getElementById("viewer").scrollTo(0, 0));
      await page.waitForFunction(() => document.querySelector(".page").querySelector("svg") && document.getElementById("pageLabel").textContent.startsWith("1 /"));
      await shot(`real-${file}`);
      assert(await page.locator(".page-error").count() === 0, `real document ${file}: ${total} pages`);
      await close();
    }
  }

  await page.goto(`${server.url}guide.html`);
  assert(await page.textContent("#url") === server.url && await page.evaluate(() => document.documentElement.scrollWidth <= screen.width), "guide shows this site's address");
  await page.goto(`${server.url}privacy.html`);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= screen.width), "privacy page fits");

  assert(outside.length === 0, `no request leaves the site ${outside.join(" ")}`);
  assert(errors.length === 0, `no console errors ${errors.join(" | ")}`);
  // Last: taking a screenshot injects a style the guide page rightly refuses.
  await page.goto(`${server.url}guide.html`);
  await shot("guide");
  await browser.close();
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
