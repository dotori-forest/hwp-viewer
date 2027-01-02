// The comparison tool has to notice every kind of difference it reports.
import assert from "node:assert";
import { canOpen, detectFormat } from "../../src/jhwp/index.js";
import { paragraph, text, walk } from "../../src/jhwp/model.js";
import { compare, compareLines, overLimit } from "./compare.mjs";
import { safeAddress } from "../../src/jhwp/hwpx.js";
import { findPages } from "../../src/jhwp/pages.js";
import { createCounter, formatNumber } from "../../src/jhwp/numbering.js";
import { inflate, openZip } from "../../src/jhwp/zip.js";
import { deflateRawSync } from "node:zlib";
import { findPlaces } from "../../src/memoPlaces.js";
import { parseXml } from "./hwpx-reference.mjs";

const line = s => paragraph([text(s)]);
const table = (...cells) => ({ type: "table", rows: 1, cols: cells.length, cells: cells.map((blocks, col) => ({ row: 0, col, rowSpan: 1, colSpan: 1, blocks })) });
const doc = (...blocks) => ({ format: "hwpx", sections: [{ blocks, headers: [[line("머리말")]], footers: [] }] });

const order = [];
walk(doc(paragraph([text("가"), table([line("나")], [paragraph([text("다"), table([line("라")])])]), { type: "note", kind: "footnote", blocks: [line("주")] }]), line("마")),
  (node, place) => node.type === "paragraph" && order.push(place[0] + node.inlines[0].text));
assert.deepEqual(order, ["b가", "b나", "b다", "b라", "n주", "b마", "m머리말"]);

const want = doc(line("첫 문단"), paragraph([table([line("칸")])]), line("끝"));
assert.deepEqual(compare(want, want).body, { total: 5, missing: 0, extra: 0, moved: 0 });
assert.deepEqual(compare(want, doc(line("첫문단"), line("끝"))), { body: { total: 5, missing: 1, extra: 0, moved: 0 }, note: { total: 0, missing: 0, extra: 0, moved: 0 }, memo: { total: 0, missing: 0, extra: 0, moved: 0 }, margin: { total: 3, missing: 0, extra: 0, moved: 0 }, tables: [1, 0], images: [0, 0] });
assert.deepEqual(compareLines(["가나", "다라"], ["가나", "다라", "다라"]), { total: 4, missing: 0, extra: 2, moved: 0 });
assert.deepEqual(compareLines(["가나", "다라", "마바"], ["다라", "마바", "가나"]), { total: 6, missing: 0, extra: 0, moved: 2 });
assert.deepEqual(compareLines(["가나다라"], ["가나", "다마"]), { total: 4, missing: 1, extra: 1, moved: 0 });
assert.deepEqual(overLimit([["가", { total: 100, missing: 1 }], ["나", { total: 1000, missing: 11 }], ["다", { total: 3, missing: 1 }], ["라", { total: 0, missing: 0 }], ["마", { total: 50, missing: 50 }]]).map(([name]) => name), ["마", "다", "나"]); // exactly 1% passes
console.log("ok - reading order; lost, repeated, moved and split text");

const xml = parseXml(`<?xml version="1.0"?><hp:p a='1&amp;2'><hp:t>가&lt;<hp:tab/>나<![CDATA[<b>]]></hp:t><!-- x --></hp:p>`).children[0];
assert.equal(xml.attrs.a, "1&2");
assert.equal(xml.children[0].children.filter(c => typeof c === "string").join(""), "가<나<b>");
const bytes = (...list) => Uint8Array.from(list);
assert.equal(detectFormat(bytes(0x50, 0x4b, 3, 4, 0)), "hwpx");
assert.equal(detectFormat(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)), "hwp");
assert.equal(detectFormat(new TextEncoder().encode("HWP Document File V3.00 \x1a")), "hwp3");
assert.equal(detectFormat(bytes()), null);
assert.equal(canOpen(bytes(0x50, 0x4b, 3, 4)), true);
assert.equal(canOpen(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)), false); // stage 2
console.log("ok - XML reference reader and file formats");

const formats = { DIGIT: [1, "1"], CIRCLED_DIGIT: [21, "㉑"], ROMAN_CAPITAL: [14, "XIV"], LATIN_SMALL: [27, "aa"], HANGUL_SYLLABLE: [15, "거"], HANGUL_JAMO: [3, "ㄷ"], CIRCLED_HANGUL_SYLLABLE: [2, "㉯"], HANGUL_PHONETIC: [21, "이십일"], IDEOGRAPH: [110, "百十"], CIRCLED_IDEOGRAPH: [99, "(99)"], UNKNOWN: [5, "5"] };
for (const [format, [n, shown]] of Object.entries(formats)) assert.equal(formatNumber(n, format), shown, format);
const count = createCounter([{ start: 3, format: "DIGIT", text: "제^1장" }, { start: 1, format: "HANGUL_SYLLABLE", text: "^1-^2." }]);
assert.deepEqual([0, 1, 1, 0, 1].map(count), ["제3장", "3-가.", "3-나.", "제4장", "4-가."]);
// As Hangul prints them: a list that begins with a deeper level has used the one above.
const skipped = ["DIGIT", "HANGUL_SYLLABLE", "DIGIT"].map((format, i) => ({ start: 1, format, text: `^${i + 1}.` }));
assert.deepEqual([2, 2, 1, 2, 1].map(createCounter(skipped)), ["1.", "2.", "나.", "1.", "다."]);
assert.deepEqual([1, 0, 1].map(createCounter(skipped)), ["가.", "2.", "가."]);
console.log("ok - automatic numbers, also after a skipped level");
for (const format of Object.keys(formats)) assert.ok(formatNumber(2e12, format).length < 20, format);
assert.equal(formatNumber(3999, "ROMAN_CAPITAL"), "MMMCMXCIX");
console.log("ok - huge numbers are written as digits");

// Pages as another engine draws them, and memos as jhwp finds them: [words before, page].
const places = (drawn, marks, pages = null) => {
  const text = drawn.body.join("").replace(/\s/g, "");
  const memos = marks.map(([words, page = null, nth = 0]) => {
    let at = -1;
    for (let i = 0; i <= nth; i++) at = text.indexOf(words, at + 1);
    return { page, start: at, at: at + words.length, end: at + words.length };
  });
  return [...findPlaces({ text, pages, memos }, drawn.body.length, i => `${drawn.top ?? ""}${drawn.body[i]}`)].filter(Boolean).map(([, page]) => page);
};
const body = Array.from({ length: 60 }, (_, i) => `${"가나다라마바사아자차"[i % 10]}${i + 100} 글 ${[2, 30, 50].includes(i) ? "담당자 확인" : ""}`);
assert.deepEqual(places({ body }, [["타", null]].slice(1)), []);
assert.deepEqual(places({ body }, [["마144글"], ["바155글"]]), [44, 55]); // far from any guess
assert.deepEqual(places({ body }, [["담당자확인", null, 2], ["담당자확인", null, 1]]), [50, 30]); // the same words on three pages
assert.deepEqual(places({ body, top: "담당자 확인" }, [["마144글"]]), [44]);
const same = Array.from({ length: 5 }, () => "확인");
assert.deepEqual(places({ body: same, top: "확인" }, [["확인", null, 3]]), [null]); // nobody can tell
assert.deepEqual(places({ body: same, top: "확인" }, [["확인", 3, 3]], 5), [3]); // the file does
assert.deepEqual(places({ body }, [["마144글", 41]], 57), [44]); // the other engine has more pages
console.log("ok - the page of a memo, or none rather than a wrong one");

for (const good of ["https://example.com/a", "http://example.com/", "mailto:a@example.com", "tel:0212345678"]) assert.ok(safeAddress(good), good);
for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "file:///C:/x", "vbscript:x", "#x", ""]) assert.ok(!safeAddress(bad), bad);
console.log("ok - only safe addresses");

// Lines are { top, first character }; the text area is 1000 high.
const at = (...tops) => ({ lines: tops.map(([top, char = 0]) => ({ at: top, size: 100, char })), tables: [] });
const pagesOf = (...paragraphs) => findPages([{ height: 1000, number: 0, paragraphs }]);
const placed = found => found.starts[0].map(p => [p.page, ...p.cuts.map(c => `${c.char}>${c.page}`), ...(p.end ? [`end ${p.end}`] : [])].join(" "));
assert.deepEqual(placed(pagesOf(at([0]), at([800]), at([0]), { ...at([0]), starts: "page" })), ["0", "0", "1", "2"]);
assert.deepEqual(placed(pagesOf(at([800], [900, 20], [0, 40], [100, 60]))), ["0 40>1"]);
assert.deepEqual(placed(pagesOf(at([800]), at([890]), at([880]), at([0]))), ["0", "0", "0", "1"]); // squeezed in at the bottom
const tall = { height: 900, rows: Array.from({ length: 25 }, () => ({ height: 100 })), split: "cell", inLine: false, offset: 0 };
assert.deepEqual(placed(pagesOf(at([0]), { ...at([500]), tables: [tall] }, at([100]))), ["0", "0 end 2", "3"]);
assert.deepEqual(findPages([{ height: 1000, number: 0, paragraphs: [at([0]), at([0])] }, { height: 1000, number: 1, paragraphs: [at([0]), { ...at([500]), number: 7 }] }]).numbers, [1, 7]);
assert.equal(pagesOf(at([0]), { lines: [], tables: [] }), null); // never laid out
console.log("ok - pages from saved line positions");

const bomb = deflateRawSync(Buffer.alloc(50_000_000));
await assert.rejects(inflate(bomb, "deflate-raw", 1_000_000), e => e.message.includes("너무 커서") && !e.handOff);
await assert.rejects(inflate(bomb.subarray(0, 100), "deflate-raw", 1e9), e => e.handOff);
for (const broken of [bytes(0x50, 0x4b, 3, 4), new Uint8Array(100)]) assert.throws(() => openZip(broken), e => e.handOff);
console.log("ok - a file that unpacks without end or is damaged");
