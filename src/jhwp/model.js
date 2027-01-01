// The document model shared by every format jhwp reads: file bytes -> this model
// -> HTML. It keeps reading order and meaning, not page or line positions.
//
// Document  { format: "hwpx" | "hwp", sections: Section[] }
// Section   { blocks: Paragraph[], headers: Paragraph[][], footers: Paragraph[][] }
// Paragraph { type: "paragraph", marker?: string, inlines: Inline[] }
//   marker is a number or bullet the program generates; it is never part of the text.
// Inline, in reading order:
//   { type: "text", text, style? }            a line break is "\n", a tab "\t"
//   { type: "table", rows, cols, cells: Cell[], caption?: Paragraph[] }
//   { type: "image", ref, alt?, caption?: Paragraph[] }
//   { type: "textbox", blocks: Paragraph[], caption?: Paragraph[] }
//   { type: "note", kind: "footnote" | "endnote" | "memo", blocks: Paragraph[] }
//   { type: "placeholder", what: "equation" | "chart" | "ole" | "video" | "drawing" }
// Cell      { row, col, rowSpan, colSpan, blocks: Paragraph[] }

// A document that goes past these is refused instead of freezing the phone.
export const LIMITS = {
  unpackedBytes: 512 * 1024 * 1024,
  tableCells: 200_000, // in one document
  depth: 32, // tables and text boxes inside each other
};

export const text = value => ({ type: "text", text: value });
export const paragraph = inlines => ({ type: "paragraph", inlines });
export const placeholder = what => ({ type: "placeholder", what });

// Visits every paragraph and object in reading order. A paragraph comes before
// what is anchored in it. visit(node, place), place being "body", "note" or "margin".
export function walk(doc, visit) {
  const blocks = (list, place) => {
    for (const p of list) {
      visit(p, place);
      for (const inline of p.inlines) {
        if (inline.type === "text") continue;
        visit(inline, place);
        const inner = inline.type === "note" ? "note" : place;
        for (const cell of inline.cells ?? []) blocks(cell.blocks, inner);
        if (inline.blocks) blocks(inline.blocks, inner);
        if (inline.caption) blocks(inline.caption, inner);
      }
    }
  };
  for (const section of doc.sections) {
    blocks(section.blocks, "body");
    for (const list of [...section.headers, ...section.footers]) blocks(list, "margin");
  }
}
