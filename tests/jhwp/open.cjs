// Opens a small made-up HWPX with one of everything jhwp promises to show, and some
// things a document must not be able to do, in the real viewer.
const { chromium, webkit, devices } = require("playwright");
const { serve, readLarge } = require("../server.cjs");
const { form } = require("./form.cjs");
const { zip } = require("./zip.cjs");

const NS = ["p:paragraph", "h:head", "s:section", "c:core"].map(n => `xmlns:h${n[0]}="http://www.hancom.co.kr/hwpml/2011/${n.slice(2)}"`).join(" ");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const borders = type => ["left", "right", "top", "bottom"].map(s => `<hh:${s}Border type="${type}" width="0.12 mm" color="#000000"/>`).join("");
const header = `<hh:head ${NS}><hh:refList>
<hh:borderFills><hh:borderFill id="1">${borders("NONE")}</hh:borderFill><hh:borderFill id="2">${borders("SOLID")}</hh:borderFill><hh:borderFill id="3">${borders("SOLID")}<hc:fillBrush><hc:winBrush faceColor="#1A1A40" alpha="0"/></hc:fillBrush></hh:borderFill></hh:borderFills>
<hh:charProperties>
<hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none"><hh:strikeout shape="3D"/></hh:charPr>
<hh:charPr id="1" height="1600" textColor="#FF0000" shadeColor="none"><hh:bold/><hh:italic/><hh:underline type="BOTTOM" shape="SOLID"/><hh:strikeout shape="SOLID"/></hh:charPr>
<hh:charPr id="2" height="1000" textColor="#000000" shadeColor="none"><hh:supscript/></hh:charPr>
<hh:charPr id="3" height="1000" textColor="#000000" shadeColor="none"><hh:italic/></hh:charPr></hh:charProperties>
<hh:numberings><hh:numbering id="1"><hh:paraHead start="1" level="1" numFormat="DIGIT">^1.</hh:paraHead><hh:paraHead start="1" level="2" numFormat="HANGUL_SYLLABLE">^2)</hh:paraHead></hh:numbering></hh:numberings>
<hh:bullets><hh:bullet id="1" char="&#xF06C;"/></hh:bullets>
<hh:paraProperties><hh:paraPr id="0"><hh:align horizontal="JUSTIFY"/></hh:paraPr><hh:paraPr id="1"><hh:heading type="NUMBER" idRef="1" level="0"/></hh:paraPr><hh:paraPr id="2"><hh:heading type="NUMBER" idRef="1" level="1"/></hh:paraPr><hh:paraPr id="3"><hh:heading type="BULLET" idRef="1" level="0"/></hh:paraPr><hh:paraPr id="4"><hh:align horizontal="CENTER"/><hh:heading type="OUTLINE" idRef="0" level="0"/></hh:paraPr><hh:paraPr id="5"><hh:heading type="BULLET" idRef="0" level="0"/></hh:paraPr></hh:paraProperties>
</hh:refList></hh:head>`;
const run = (inner, char = 0) => `<hp:run charPrIDRef="${char}">${inner}</hp:run>`;
const p = (inner, para = 0, char = 0) => `<hp:p paraPrIDRef="${para}">${inner.startsWith("<hp:run") ? inner : run(inner.startsWith("<") ? inner : `<hp:t>${inner}</hp:t>`, char)}</hp:p>`;
const cell = (row, col, inner, { rows = 1, cols = 1, fill = 2, width = 8000, height = 2000 } = {}) => `<hp:tc borderFillIDRef="${fill}"><hp:subList vertAlign="CENTER">${inner}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${cols}" rowSpan="${rows}"/><hp:cellSz width="${width}" height="${height}"/></hp:tc>`;
const table = (rows, cols, ...lines) => `<hp:tbl rowCnt="${rows}" colCnt="${cols}"><hp:pos treatAsChar="1"/>${lines.map(l => `<hp:tr>${l}</hp:tr>`).join("")}</hp:tbl>`;
const picture = ref => `<hp:pic><hp:sz width="9000" height="6000"/><hp:pos treatAsChar="1"/><hc:img binaryItemIDRef="${ref}"/></hp:pic>`;
const link = (address, text) => `<hp:ctrl><hp:fieldBegin id="7" type="HYPERLINK"><hp:parameters><hp:stringParam name="Command">${address}</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl><hp:t>${text}</hp:t><hp:ctrl><hp:fieldEnd beginIDRef="7"/></hp:ctrl>`;
const body = [
  p("개요 제목", 4),
  p(table(1, 1, cell(0, 0, p("제목 상자")))),
  p("첫째", 1), p("하나", 2), p("둘", 2), p("둘째", 1), p("다시", 2), p("점", 3), p("정의 없는 점", 5),
  p(run("<hp:t>보통 </hp:t>") + run("<hp:t>강조</hp:t>", 1) + run("<hp:t>위</hp:t>", 2) + run("<hp:t>Latin</hp:t>", 3)),
  p("<hp:t>남김<hp:deleteBegin Id=\"1\"/>지운글<hp:deleteEnd Id=\"1\"/> 추가<hp:insertBegin Id=\"2\"/>한글<hp:insertEnd Id=\"2\"/></hp:t>"),
  p(`<hp:compose circleType="SHAPE_RECTANGLE" composeText="7"/><hp:t>번 &#xF02B3; 끝</hp:t>`),
  p(table(3, 3, cell(0, 0, p("병합"), { rows: 2 }) + cell(0, 1, p("넓은 칸"), { cols: 2, fill: 3 }), cell(1, 1, p(table(2, 2, cell(0, 0, p("안쪽1")) + cell(0, 1, p("안쪽2")), cell(1, 0, p("안쪽3")) + cell(1, 1, p("안쪽4"))))) + cell(1, 2, p("나")), cell(2, 0, p("다")) + cell(2, 1, p("라")) + cell(2, 2, p("마")))),
  p(table(2, 14, ...[0, 1].map(r => Array.from({ length: 14 }, (_, c) => cell(r, c, p(`칸${r}-${c} 내용`))).join("")))),
  p(picture("image1")), p(picture("image2")),
  p(`<hp:rect><hp:lineShape style="SOLID"/><hp:drawText><hp:subList>${p("글상자 글")}</hp:subList></hp:drawText></hp:rect>`),
  p(`<hp:t>식 </hp:t><hp:equation><hp:script>x</hp:script></hp:equation><hp:t> 뒤</hp:t><hp:ctrl><hp:footNote number="1"><hp:subList>${p("주석 글")}</hp:subList></hp:footNote></hp:ctrl>`),
  p(link("https\\://example.com/a;1;0;0;", "좋은 주소")), p(link("javascript:alert(1);1;0;0;", "나쁜 주소")),
  p("&lt;img src=x onerror=\"window.hacked=1\"&gt;&lt;script&gt;window.hacked=1&lt;/script&gt;"),
  p("<hp:t>목차<hp:tab width=\"100\" leader=\"3\" type=\"2\"/>12</hp:t>"),
].join("");
const pack = (sections, extra = {}) => zip({
  mimetype: "application/hwp+zip", "Contents/header.xml": header,
  "Contents/content.hpf": `<opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest><opf:item id="image1" href="BinData/image1.png"/><opf:item id="image2" href="BinData/image2.wmf"/>${sections.map((_, i) => `<opf:item id="s${i}" href="Contents/section${i}.xml"/>`).join("")}</opf:manifest><opf:spine>${sections.map((_, i) => `<opf:itemref idref="s${i}"/>`).join("")}</opf:spine></opf:package>`,
  ...Object.fromEntries(sections.map((s, i) => [`Contents/section${i}.xml`, `<hs:sec ${NS}>${s}</hs:sec>`])),
  "BinData/image1.png": PNG, "BinData/image2.wmf": "not a picture a browser knows", ...extra,
});
// A page with a text area 10000 wide and high, and paragraphs with saved line positions.
const sheet = `<hp:secPr><hp:pagePr landscape="WIDELY" width="12000" height="12000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="0" footer="0"/></hp:pagePr></hp:secPr>`;
const placed = (inner, lines, more = "") => p(inner).replace("<hp:p ", `<hp:p ${more} `).replace(/<\/hp:p>$/, `<hp:linesegarray>${lines.map(([top, char = 0]) => `<hp:lineseg textpos="${char}" vertpos="${top}" vertsize="1000"/>`).join("")}</hp:linesegarray></hp:p>`);
const tall = table(4, 1, ...[0, 1, 2, 3].map(r => cell(r, 0, p(`줄${r}`), { height: 3000 }).replace("</hp:tc>", `<hp:cellMargin top="2500" bottom="2500"/></hp:tc>`))).replace(/<hp:tbl (.*?)><hp:pos treatAsChar="1"\/>/, `<hp:tbl $1 textWrap="TOP_AND_BOTTOM" pageBreak="CELL"><hp:sz width="9000" height="12000"/><hp:pos treatAsChar="0" vertRelTo="PARA" vertOffset="0"/><hp:inMargin top="100" bottom="100"/>`); // the margins of these cells are not in use
const backdrop = text => `<hp:container textWrap="BEHIND_TEXT"><hp:sz width="11000" height="11000"/><hp:pos treatAsChar="0" vertRelTo="PAPER"/><hp:rect><hp:drawText><hp:subList>${p(text)}</hp:subList></hp:drawText></hp:rect></hp:container>`;
const paged = [
  placed(`${sheet}<hp:ctrl><hp:newNum num="5" numType="PAGE"/></hp:ctrl><hp:t>첫 쪽</hp:t>`, [[0]]),
  placed(`${backdrop("되풀이 글")}<hp:t>가나다라마바사</hp:t>`, [[8000], [9000, 10], [0, 12]]), // the object counts as 8
  placed(`${backdrop("표지 글")}<hp:t>셋째</hp:t>`, [[5000]]),
  placed(tall, [[6000]]),
  placed("표 뒤", [[3000]]), placed("새 쪽", [[0]], `pageBreak="1"`),
].join("");
let deep = p("바닥");
for (let i = 0; i < 40; i++) deep = p(table(1, 1, cell(0, 0, deep)));

(async () => {
  const server = await serve();
  await Promise.all([chromium, webkit].map(async type => {
    const assert = (cond, msg) => { if (!cond) { console.error(`FAIL: ${type.name()}:`, msg); process.exitCode = 1; } else console.log(`ok - ${type.name()}: ${msg}`); };
    const browser = await type.launch();
    const { defaultBrowserType, ...phone } = devices["iPhone 15"];
    const context = await browser.newContext({ ...phone, viewport: { width: 390, height: 700 }, serviceWorkers: "block" });
    context.setDefaultTimeout(20000);
    const page = await context.newPage();
    const errors = [], requests = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => m.type() === "error" && !/panicked|attempted to take ownership/.test(m.text()) && errors.push(m.text()));
    await page.goto(server.url);
    page.on("request", r => /^(data|blob):/.test(r.url()) || /\/(vendor\/rhwp|fonts)\//.test(r.url()) && r.url().startsWith(server.url) || requests.push(r.url()));
    // rhwp stops at some of these documents, which have no page setup; then large letters
    // come by themselves, and otherwise with the button.
    const pick = async (name, buffer) => {
      await page.evaluate(() => { document.getElementById("docName").textContent = ""; });
      await page.setInputFiles("#fileInput", { name, mimeType: "application/octet-stream", buffer });
      await page.waitForFunction(() => document.getElementById("busy").hidden && (document.getElementById("docName").textContent || document.getElementById("message").textContent), null, { timeout: 60000 });
      if (await page.isVisible("#readingBtn")) await readLarge(page);
    };

    await pick("모두.hwpx", pack([body, p("둘째 구역")]));
    await page.waitForSelector("#reading:not([hidden])");
    await page.waitForFunction(() => document.querySelector(".jhwp-picture img")?.naturalWidth && document.querySelector(".jhwp-picture .jhwp-missing"));
    const is = await page.evaluate(() => {
      const root = document.querySelector(".jhwp");
      const all = s => [...root.querySelectorAll(s)];
      const line = text => all(".jhwp-p").find(x => x.textContent.includes(text));
      const look = el => getComputedStyle(el);
      const strong = [...line("보통").children].find(x => x.textContent === "강조");
      const wide = all(".jhwp-scroll[tabindex]");
      const merged = all("td").find(x => x.textContent === "병합");
      const dark = all("td").find(x => x.textContent === "넓은 칸");
      return {
        text: root.textContent,
        heading: root.querySelector("h2")?.textContent,
        box: line("제목 상자").closest(".jhwp-box")?.className ?? "",
        markers: all(".jhwp-marker").map(x => x.textContent.trim()).join(" "),
        strong: look(strong).fontWeight >= 700 && look(strong).fontStyle === "normal" && look([...line("보통").children].find(x => x.textContent === "Latin")).fontStyle === "italic" && /underline/.test(look(strong).textDecorationLine) && /line-through/.test(look(strong).textDecorationLine) && look(strong).color === "rgb(255, 0, 0)",
        plain: look(line("첫째")).textDecorationLine === "none" && !line("첫째").querySelector("[style*=line-through]"),
        sup: line("보통").querySelector("sup")?.textContent,
        frames: all(".jhwp-frame.jhwp-box").map(x => x.textContent).join(),
        merged: merged.rowSpan === 2 && dark.colSpan === 2 && !!merged.closest("table").querySelector("table"),
        light: look(dark.querySelector(".jhwp-p")).color,
        wide: wide.length === 1 && wide[0].scrollWidth > wide[0].clientWidth,
        fits: document.getElementById("viewer").scrollWidth <= innerWidth,
        picture: (r => Math.round(r.width / r.height * 10))(root.querySelector(".jhwp-picture img").getBoundingClientRect()),
        missing: all(".jhwp-missing").map(x => x.textContent).join(),
        links: all("a").map(a => `${a.textContent}|${a.href}|${a.rel}`).join(),
        contents: [...line("목차").children].map(x => x.textContent).join("|"),
        made: all("script, iframe, object").length + all("img").filter(i => !i.closest(".jhwp-picture")).length, hacked: !!window.hacked,
      };
    });
    assert(is.heading === "개요 제목" && is.text.endsWith("둘째 구역"), "outline paragraphs are headings; sections follow in order");
    assert(is.markers === "1. 가) 나) 2. 가) ● ●", `numbers count by level and start over, bullets use ordinary characters, also undefined ones (${is.markers})`);
    assert(is.strong && is.plain && is.sup === "위", "bold, underline, strike, colour and superscript; \"3D\" is no strike; only Latin text is slanted");
    assert(!is.text.includes("지운글") && is.text.includes("남김 추가한글"), "text removed with change tracking is hidden, added text stays");
    assert(is.frames === "7,3", "characters in a frame, typed over or from Hangul's own font");
    assert(is.box.includes("jhwp-box") && is.merged, "a one-cell table is a box; merged cells and a table in a table");
    assert(is.light === "rgb(255, 255, 255)", "text on a dark cell is light");
    assert(is.wide && is.fits, "only the wide table scrolls sideways");
    assert(is.picture === 15 && is.text.includes("글상자 글"), `pictures keep their shape, text boxes are read (${is.picture})`);
    assert(is.missing === "[지원하지 않는 그림],[수식],[각주 1]", `what cannot be shown is marked in place (${is.missing})`);
    assert(is.links === "좋은 주소|https://example.com/a|noopener noreferrer", "only safe addresses become links");
    assert(is.contents === "목차||12", "table of contents line");
    assert(!is.made && !is.hacked && is.text.includes("<img src=x onerror="), "markup in a document stays text");
    assert((await page.textContent("#readingNoticeText")).includes("수식 1개"), "formulas are announced at the top");
    const sheets = () => page.evaluate(() => [...document.querySelectorAll(".jhwp-page")].map(s => [...s.children].map(x => x.textContent).join("|")));
    await pick("쪽.hwpx", pack([paged], { "Contents/masterpage0.xml": `<hm:masterPage xmlns:hm="m" ${NS}><hp:subList>${p("되풀이 글")}</hp:subList></hm:masterPage>` }));
    await page.waitForFunction(() => document.getElementById("docName").textContent === "쪽.hwpx" && document.getElementById("busy").hidden);
    const pages = await sheets();
    assert(pages.length === 4 && pages[0] === "첫 쪽|가나다라|5쪽" && pages[3] === "새 쪽|9쪽", `a sheet for every page, a paragraph cut where the page ends, printed numbers (${pages.join(" / ")})`);
    assert(pages[1].startsWith("마바사|표지 글") && pages[1].endsWith("|6–7쪽") && pages[2] === "표 뒤|8쪽" && ["줄0", "줄1", "줄2", "줄3"].every(t => pages[1].includes(t)), "a table over pages stays whole and says so");
    assert(!pages.join().includes("되풀이 글"), "what the master page repeats is not in the text; other text behind a page is");
    await pick("모름.hwpx", pack([p("하나") + p("둘").replace("<hp:p ", `<hp:p pageBreak="1" `)]));
    await page.waitForFunction(() => document.getElementById("docName").textContent === "모름.hwpx" && document.getElementById("busy").hidden);
    assert((await sheets()).join("/") === "하나/둘" && !await page.isVisible("#pageLabel"), "without saved positions only the writer's breaks, and no numbers");

    assert(!requests.length, `reading asks the network for nothing ${requests.join(" ")}`);

    // Spaces at the start: of the first line only, or before a bullet of all its text.
    const long = "화면 폭보다 긴 글이라 둘째 줄이 생긴다 ".repeat(3);
    await pick("빈칸.hwpx", pack([p(`    ${long}`) + p(`  ○ ${long}`) + p(`<hp:pic><hp:sz width="2000" height="2000"/><hp:pos treatAsChar="0" horzRelTo="COLUMN" horzAlign="RIGHT" horzOffset="0"/><hc:img binaryItemIDRef="image1"/></hp:pic>`)]));
    const starts = await page.evaluate(() => {
      const sheet = document.querySelector(".jhwp-page"), look = getComputedStyle(sheet), size = parseFloat(look.fontSize), from = sheet.getBoundingClientRect().left + parseFloat(look.paddingLeft);
      const em = [...sheet.querySelectorAll(".jhwp-p")].slice(0, 2).map(p => { const r = document.createRange(), walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT), left = []; let last = -99; while (walk.nextNode()) for (let i = 0; i < walk.currentNode.length; i++) { if (!walk.currentNode.data[i].trim()) continue; r.setStart(walk.currentNode, i); r.setEnd(walk.currentNode, i + 1); const b = r.getBoundingClientRect(); if (b.top - last > size) { left.push(Math.round((b.left - from) / size * 10) / 10); last = b.top; } } return left.slice(0, 2); });
      const picture = sheet.querySelector(".jhwp-picture").getBoundingClientRect();
      return { em, picture: [picture.width / size, sheet.getBoundingClientRect().right - parseFloat(look.paddingRight) - picture.right] };
    });
    assert(Math.abs(starts.em[0][0] - 2) < .2 && starts.em[0][1] < .2 && Math.abs(starts.em[1][0] - 1) < .3 && starts.em[1][1] > 2, `typed spaces move the first line, or all of what a bullet begins (${JSON.stringify(starts.em)} em)`);
    assert(Math.abs(starts.picture[0] - 2) < .1 && Math.abs(starts.picture[1]) < 2, `a picture keeps its size next to the letters and its side (${starts.picture})`);

    await page.tap("#closeDocBtn");
    await pick("깊음.hwpx", pack([deep]));
    assert(await page.isVisible("#empty") && (await page.textContent("#message")).includes("문제가 생겼습니다"), "a document neither can open leads back to the start screen with a message");
    const why = await page.evaluate(async bytes => {
      const jhwp = await import(performance.getEntriesByType("resource").find(e => e.name.includes("/src/jhwp/index.js")).name);
      return jhwp.open(new Uint8Array(bytes)).then(() => "", error => error.message);
    }, [...pack([deep])]);
    assert(why.includes("너무 깊게"), "tables nested without end are refused with a reason");
    await pick("글자.hwpx", pack([p("앞\u0001뒤")]));
    await page.waitForSelector("#reading:not([hidden])");
    assert((await page.textContent(".jhwp")) === "앞뒤", "characters XML forbids do not stop the document");
    await page.setInputFiles("#fileInput", { name: "서식.hwpx", mimeType: "application/octet-stream", buffer: form() });
    await page.waitForFunction(() => document.getElementById("docName").textContent === "서식.hwpx" && document.querySelector(".page svg text") && document.getElementById("busy").hidden, null, { timeout: 60000 });
    assert(await page.isVisible("#readingBtn"), "after documents rhwp stopped at, a sound one opens in the original look");
    assert(!errors.length, `no console errors ${errors.join(" | ")}`);
    await browser.close();
  }));
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
