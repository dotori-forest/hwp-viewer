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
  const close = () => page.tap("#closeDocBtn");
  const message = () => page.textContent("#message");

  await page.goto(server.url);
  await shot("start");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= screen.width), "start screen fits the width");

  for (const ext of ["hwp", "hwpx"]) {
    await page.setInputFiles("#fileInput", { name: `신청서.${ext}`, mimeType: "application/octet-stream", buffer: samples[ext] });
    await opened(`신청서.${ext}`);
    const first = await page.locator(".page").first().evaluate(el => ({ text: el.textContent.replace(/\s/g, ""), ratio: el.offsetHeight / el.offsetWidth }));
    assert(first.text.includes("홍길동") && Math.abs(first.ratio - 297 / 210) < 0.02, `${ext}: chosen file is drawn on A4 pages`);
    await shot(ext);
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

  // Automatic opening from the address (#d=<Base64>.)
  const address = async (payload, fresh) => {
    await page.evaluate(() => { document.getElementById("message").textContent = ""; }); // else the last one could match
    if (fresh) { await page.goto("about:blank"); await page.goto(`${server.url}#d=${payload}`); }
    else await page.evaluate(h => { location.hash = h; }, `#d=${payload}`);
  };
  const wiped = () => page.url() === server.url;
  for (const ext of ["hwp", "hwpx"]) {
    const base64 = samples[ext].toString("base64");
    await address(`${base64}.`, true);
    await opened(`문서.${ext}`);
    assert(wiped(), `${ext}: opens from the address on loading, address wiped`);
    await address(`${encodeURIComponent(base64)}.`); // over the open document
    await page.waitForFunction(() => !document.getElementById("busy").hidden);
    await opened(`문서.${ext}`);
    assert(wiped() && /[+/=]/.test(base64), `${ext}: percent-encoded address opens in an open tab`);
  }
  const refused = async (payload, text, label, fresh) => {
    await address(payload, fresh);
    await page.waitForFunction(t => document.getElementById("message").textContent.includes(t), text);
    assert(wiped() && await page.isVisible("#pasteBtn") && await page.isVisible("#pickBtn"), `address: ${label}`);
  };
  const whole = samples.hwp.toString("base64");
  await refused(whole.slice(0, whole.length >> 1), "중간에 잘렸습니다", "cut-off one closes the open document and offers the buttons");
  for (const ext of ["hwp", "hwpx"]) {
    const base64 = samples[ext].toString("base64");
    for (const [tail, label] of [["&end", "&end"], ["%2E", "%2E"], ["", "no end mark but a complete document"]]) {
      await address(base64 + tail, true);
      await opened(`문서.${ext}`);
      assert(wiped(), `address: ${ext}: ${label}`);
    }
    const cut = base64.slice(0, -40);
    await refused(cut, `잘렸습니다(${cut.length.toLocaleString("ko-KR")}자 도착, 마지막 글자: `, `${ext}: last 40 characters missing, count shown`, true);
  }
  await shot("cut");
  assert(/^버전 \d+\.\d+\.\d+$/.test((await page.textContent(".version")).trim()), "version is shown");
  await refused("abc%2", "중간에 잘렸습니다", "cut inside a percent code");
  await refused("안녕하세요.", "한글 문서가 아닙니다", "ordinary text");
  await refused("%E0%A4%A.", "한글 문서가 아닙니다", "broken percent code");
  await refused(`${Buffer.from("이것은 한글 문서가 아닌 텍스트입니다").toString("base64")}.`, "한글 문서가 아닙니다", "other data");
  await address(`${samples.lockedHwp.toString("base64")}.`, true);
  await page.fill("#password-input", "test1234");
  await page.keyboard.press("Enter");
  await opened("문서.hwp");
  assert(wiped(), "address: locked document asks for its password");
  await close();

  if (process.env.REAL) {
    for (const file of fs.readdirSync(process.env.REAL).filter(f => /\.hwpx?$/.test(f) && !f.startsWith("locked"))) {
      await page.setInputFiles("#fileInput", path.join(process.env.REAL, file));
      await opened(file, 0);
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
  assert(await page.textContent("#autoUrl") === `${server.url}#d=[Base64로 인코딩됨]&end`, "guide shows the automatic address");
  await page.evaluate(() => document.getElementById("auto").scrollIntoView());
  await shot("guide");
  await browser.close();
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
