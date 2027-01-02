// Memos on their own, for a view that is not jhwp's.
import { render } from "./render.js";

const LONG = 24; // letters of the text before a memo that are shown with it
const LETTERS = /[^\p{L}\p{N}]/gu;

// { text, pages, memos: { page, start, at, end, element }[] }, or null without memos. text is the
// letters and digits of the document; a memo stands at `at` in it, its paragraph goes
// from `start` to `end`. page is an index and pages their number, both null if the file does not tell.

export function memosOf(doc) {
  const found = [];
  const said = [];
  let length = 0;
  const say = text => { const letters = text.replace(LETTERS, ""); said.push(letters); length += letters.length; };
  const look = (list, page) => {
    for (const p of list) {
      const at = page ?? p.page ?? 0;
      let before = "";
      if (p.marker) say(p.marker);
      const start = length;
      const first = found.length;
      for (const i of p.inlines) {
        if (i.type === "text") { before += i.text; say(i.text); }
        else if (i.type === "number") say(i.text);
        else if (i.type === "note" && i.kind === "memo") found.push({ memo: i, page: at, start, at: length, before: before.replace(/\s+/g, " ").trim() });
        for (const cell of i.cells ?? []) look(cell.blocks, at);
        if (i.type === "textbox") look(i.blocks, at);
      }
      for (const memo of found.slice(first)) memo.end ??= length;
    }
  };
  for (const section of doc.sections) look(section.blocks);
  if (!found.length) return null;

  // Drawn as a document that has nothing but them, each on a page of its own.
  const blocks = found.map(({ memo }, page) => ({ type: "paragraph", inlines: [memo], page }));
  const { element } = render({ ...doc, sections: [{ blocks, headers: [], footers: [] }], pages: { numbers: null, count: blocks.length } });
  const drawn = [...element.querySelectorAll(".jhwp-memo")];
  const known = doc.pages.numbers !== null;
  const memos = found.map(({ page, before, start, at, end }, i) => {
    const el = drawn[i];
    const number = document.createElement("span"); // there is no mark in the text to lead back to
    number.className = "jhwp-memo-number";
    number.textContent = `메모${i + 1}`;
    el.querySelector(".jhwp-memo-number").replaceWith(number);
    if (before) {
      const quote = document.createElement("p");
      quote.className = "jhwp-memo-about";
      quote.textContent = before.length > LONG ? `…${before.slice(-LONG).trimStart()}` : before;
      el.querySelector(".jhwp-memo-text").prepend(quote);
    }
    return { page: known ? page : null, start, at, end, element: el };
  });
  return { text: said.join(""), pages: known ? doc.pages.count : null, memos };
}
