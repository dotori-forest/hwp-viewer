// The comparison tool has to notice every kind of difference it reports.
import assert from "node:assert";
import { canOpen, detectFormat } from "../../src/jhwp/index.js";
import { paragraph, text, walk } from "../../src/jhwp/model.js";
import { compare, compareLines } from "./compare.mjs";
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
assert.deepEqual(compare(want, doc(line("첫문단"), line("끝"))), { body: { total: 5, missing: 1, extra: 0, moved: 0 }, note: { total: 0, missing: 0, extra: 0, moved: 0 }, margin: { total: 3, missing: 0, extra: 0, moved: 0 }, tables: [1, 0], images: [0, 0] });
assert.deepEqual(compareLines(["가나", "다라"], ["가나", "다라", "다라"]), { total: 4, missing: 0, extra: 2, moved: 0 });
assert.deepEqual(compareLines(["가나", "다라", "마바"], ["다라", "마바", "가나"]), { total: 6, missing: 0, extra: 0, moved: 2 });
assert.deepEqual(compareLines(["가나다라"], ["가나", "다마"]), { total: 4, missing: 1, extra: 1, moved: 0 });
console.log("ok - reading order; lost, repeated, moved and split text");

const xml = parseXml(`<?xml version="1.0"?><hp:p a='1&amp;2'><hp:t>가&lt;<hp:tab/>나<![CDATA[<b>]]></hp:t><!-- x --></hp:p>`).children[0];
assert.equal(xml.attrs.a, "1&2");
assert.equal(xml.children[0].children.filter(c => typeof c === "string").join(""), "가<나<b>");
const bytes = (...list) => Uint8Array.from(list);
assert.equal(detectFormat(bytes(0x50, 0x4b, 3, 4, 0)), "hwpx");
assert.equal(detectFormat(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)), "hwp");
assert.equal(detectFormat(new TextEncoder().encode("HWP Document File V3.00 \x1a")), "hwp3");
assert.equal(detectFormat(bytes()), null);
assert.equal(canOpen(bytes(0x50, 0x4b, 3, 4)), false); // stage 0 opens nothing itself
console.log("ok - XML reference reader and file formats");
