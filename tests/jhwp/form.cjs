// A made-up one-page form with the things that decide whether reading looks like the
// original: a title between thick lines, two kinds of font, spacing, a six-column table
// with empty rows, and a memo.   node tests/jhwp/form.cjs out.hwpx
const fs = require("fs");
const { zip } = require("./zip.cjs");

const NS = `xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"`;
const LANGS = ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"];
const all = value => LANGS.map(l => `${l}="${value}"`).join(" ");
const FONTS = ["함초롬바탕", "맑은 고딕", "HY헤드라인M"];
const char = (id, { size, font = 0, bold, italic, color = "#000000", spacing = 0 }) => `<hh:charPr id="${id}" height="${size * 100}" textColor="${color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1"><hh:fontRef ${all(font)}/><hh:ratio ${all(100)}/><hh:spacing ${all(spacing)}/><hh:relSz ${all(100)}/><hh:offset ${all(0)}/>${italic ? "<hh:italic/>" : ""}${bold ? "<hh:bold/>" : ""}<hh:underline type="NONE" shape="SOLID" color="#000000"/><hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>`;
const para = (id, { align = "JUSTIFY", left = 0, indent = 0, prev = 0, next = 0, line = 160 }) => `<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0"><hh:align horizontal="${align}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/><hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/><hh:autoSpacing eAsianEng="0" eAsianNum="0"/><hh:margin><hc:intent value="${indent * 100}" unit="HWPUNIT"/><hc:left value="${left * 100}" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="${prev * 100}" unit="HWPUNIT"/><hc:next value="${next * 100}" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="${line}" unit="HWPUNIT"/><hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>`;
const border = (id, [left, right, top, bottom], fill) => `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>${[["left", left], ["right", right], ["top", top], ["bottom", bottom]].map(([side, line]) => `<hh:${side}Border type="${line ? line[2] ?? "SOLID" : "NONE"}" width="${line ? line[0] : 0.1} mm" color="${line ? line[1] : "#000000"}"/>`).join("")}<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>${fill ? `<hc:fillBrush><hc:winBrush faceColor="${fill}" hatchColor="#999999" alpha="0"/></hc:fillBrush>` : ""}</hh:borderFill>`;
const thin = [0.12, "#000000"], thick = [0.7, "#1F3864"];
const list = (name, items) => `<hh:${name} itemCnt="${items.length}">${items.join("")}</hh:${name}>`;
const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><hh:head ${NS} version="1.4" secCnt="1"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>
${list("fontfaces", LANGS.map(l => `<hh:fontface lang="${l.toUpperCase()}" fontCnt="${FONTS.length}">${FONTS.map((f, i) => `<hh:font id="${i}" face="${f}" type="TTF" isEmbedded="0"/>`).join("")}</hh:fontface>`))}
${list("borderFills", [border(1, []), border(2, [null, null, thick, thick]), border(3, [thin, thin, thin, thin]), border(4, [thin, thin, [0.4, "#000000"], [0.5, "#000000", "DOUBLE_SLIM"]], "#DEEAF6")])}
${list("charProperties", [char(0, { size: 11 }), char(1, { size: 18, font: 1, bold: true }), char(2, { size: 11, font: 2 }), char(3, { size: 10 }), char(4, { size: 10, font: 1, bold: true }), char(5, { size: 11, italic: true }), char(6, { size: 11, color: "#0000FF" })])}
${list("tabProperties", [`<hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/>`])}
${list("paraProperties", [para(0, {}), para(1, { align: "CENTER", line: 130 }), para(2, { left: 10, indent: -10, next: 3, line: 150 }), para(3, { align: "CENTER" }), para(4, { align: "RIGHT" }), para(5, { prev: 10, next: 4 })])}
${list("styles", [`<hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/>`])}
</hh:refList></hh:head>`;

const t = text => `<hp:t>${text}</hp:t>`;
const run = (inner, style = 0) => `<hp:run charPrIDRef="${style}">${inner}</hp:run>`;
let id = 0;
const p = (runs, shape = 0) => `<hp:p id="${id++}" paraPrIDRef="${shape}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${runs}</hp:p>`;
const cell = (row, col, width, height, inner, fill, span = 1) => `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${fill}"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${inner}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${span}" rowSpan="1"/><hp:cellSz width="${width}" height="${height}"/><hp:cellMargin left="510" right="510" top="900" bottom="900"/></hp:tc>`;
const table = (cols, rows, height) => `<hp:tbl id="${1000 + id++}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="${rows.length}" colCnt="${cols}" cellSpacing="0" borderFillIDRef="3" noAdjust="0"><hp:sz width="48180" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="510" right="510" top="141" bottom="141"/>${rows.map(r => `<hp:tr>${r}</hp:tr>`).join("")}</hp:tbl>`;
const widths = [3600, 9000, 9000, 7000, 7000, 12580];
const heads = ["순번", "품명", "규격", "수량", "단가", "비고"];
const row = (at, texts, height, fill, style) => texts.map((text, c) => cell(at, c, widths[c], height, p(run(text ? t(text) : "", style), 3), fill)).join("");
const memo = (text, inner, author, date) => `<hp:ctrl><hp:fieldBegin id="77" type="MEMO" name="" editable="1" dirty="1" zorder="1" fieldid="623209829"><hp:parameters cnt="3" name=""><hp:integerParam name="Number">1</hp:integerParam><hp:stringParam name="Author">${author}</hp:stringParam><hp:stringParam name="CreateDateTime">${date}</hp:stringParam></hp:parameters><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${p(run(t(inner), 3))}</hp:subList></hp:fieldBegin></hp:ctrl>${t(text)}<hp:ctrl><hp:fieldEnd beginIDRef="77" fieldid="623209829"/></hp:ctrl>`;
const page = `<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0"><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/><hp:pagePr landscape="WIDELY" width="59528" height="84186" gutterType="LEFT_ONLY"><hp:margin header="2834" footer="2834" gutter="0" left="5669" right="5669" top="4251" bottom="4251"/></hp:pagePr></hp:secPr>`;

const body = empty => [
  p(run(page) + run(table(1, [cell(0, 0, 48180, 4000, p(run(t("2027년 시험용 비품 구매 요청서(안)"), 1), 1), 2)], 4000)), 1),
  p(""),
  p(run(t("작성일: 2027. 1. 4.(월)")), 4),
  p(run(t("1. 요청 개요"), 2), 5),
  p(run(memo("○ (목적) ", "목적을 한 줄로 줄일 수 있는지 확인해 주세요.", "검토자", "2027-01-03T09:10:00Z")) + run(t("시험실에서 함께 쓰는 비품이 낡아 새로 구매하려는 것으로, 이 문장은 화면 폭에 맞춰 여러 줄로 흐르는지 보려고 길게 썼습니다.")), 2),
  p(run(t("○ ")) + run(t("(예산)"), 5) + run(t(" 총 1,250천원 이내에서 집행하며 ")) + run(t("세부 내역은 아래 표와 같습니다."), 6), 2),
  p(run(t("2. 구매 내역"), 2), 5),
  p(run(table(6, [row(0, heads, 2400, 4, 4), row(1, ["1", "책상", "대형", "2", "15만", "조절"], 2400, 3, 3), row(2, ["2", "의자", "일반형", "4", "8만", "팔걸이<hp:lineBreak/>없음"], 2400, 3, 3), ...Array.from({ length: empty }, (_, r) => row(r + 3, ["", "", "", "", "", ""], 1700, 3, 3))], 7200 + 1700 * empty))),
  p(""),
  p(run(t("붙임  견적서 1부.  끝."))),
].join("");

const form = ({ empty = 3 } = {}) => wrap(body(empty));
const wrap = (inner, { head = header, files = {} } = {}) => zip({
  mimetype: "application/hwp+zip",
  "version.xml": `<?xml version="1.0" encoding="UTF-8"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.4"/>`,
  "META-INF/container.xml": `<?xml version="1.0" encoding="UTF-8"?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>`,
  "Contents/content.hpf": `<?xml version="1.0" encoding="UTF-8"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id=""><opf:metadata/><opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest><opf:spine><opf:itemref idref="header"/><opf:itemref idref="section0"/></opf:spine></opf:package>`,
  "Contents/header.xml": head,
  "Contents/section0.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><hs:sec ${NS}>${inner}</hs:sec>`,
  ...files,
});

module.exports = { form, wrap, header, parts: { p, run, t, table, cell, memo, page } };
if (require.main === module) fs.writeFileSync(process.argv[2], form());
