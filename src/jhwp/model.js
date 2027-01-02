// The document model shared by every format jhwp reads: file bytes -> this model
// -> HTML. It keeps reading order and meaning, not page or line positions.
// Lengths are in points, colours "#rrggbb"; whatever is absent is the default.
//
// Document  { format: "hwpx" | "hwp", sections: Section[], images: Map<ref, () => Promise<Uint8Array>>, pages }
//   pages is { count, numbers }: the printed number of every page, or null when unknown
// Section   { width: of the text area, blocks: Paragraph[], headers: Paragraph[][], footers: Paragraph[][] }
// Paragraph { type: "paragraph", marker?: string, style?: ParagraphStyle, inlines: Inline[] }
//   Those of the body also have page, its index, endPage when a table in it ends on a
//   later one, and continued: true for the rest of a paragraph cut at the end of a page.
//   size is the letter size of a paragraph without anything in it.
//   marker is a number or bullet the program generates; it is never part of the text.
// ParagraphStyle { align?: "center" | "right" | "justify", left?, indent?, before?, after?,
//   line?: times the letter size, or lineHeight?, outline?: 0-based level, frame?: { fill, borders, connect } }
// Inline, in reading order:
//   { type: "text", text, style?: TextStyle, href?, shape? }   a line break is "\n", a tab "\t"
//     (the tab before a page number in a table of contents is TO_RIGHT); shape is how
//     characters typed over each other are framed: "circle" | "box", "-fill" added, or "overlap"
//   { type: "number", text }                  generated in the line, such as a caption's
//   { type: "control", kind: "check" | "radio" | "button" | "select" | "edit", text, checked? }
//   { type: "table", rows, cols, cells: Cell[], height?, inLine, place?: "center" | "right", caption?: Caption }
//   { type: "image", ref, width, height, inLine, place?, crop?, rotate?, alt?, href?, caption?: Caption }
//     crop is { left, top, width, height } in parts of the picture
//   { type: "textbox", blocks: Paragraph[], fill?, borders?, width?, inLine, place?, caption?: Caption }
//     inLine objects stand in the line like a letter; text flows past the others
//   { type: "note", kind: "footnote" | "endnote" | "memo", number?, author?, date?, blocks: Paragraph[] }
//     a memo stands after the words it is about
//   { type: "placeholder", what: "equation" | "chart" | "ole" | "video" | "drawing", plain?, caption?: Caption }
//     plain marks a line or an empty rectangle, which carries nothing to read
// TextStyle { size?, bold?, italic?, underline?, strike?, color?, background?, script?: "sup" | "sub", ruby?,
//   serif?, spacing?: between letters, in parts of their size }
// Cell      { row, col, rowSpan, colSpan, header?, width, height, above?, below?: margins, fill?, gradient?, vertical?, borders?, blocks: Paragraph[] }
//   gradient is { angle, colors } from the top down, fill then being their average
//   borders is { top, right, bottom, left }, each { width, color, shape?: "dashed" | "dotted" | "double" } or null
// Caption   Paragraph[], beside captionFirst: true when it stands above

// A document that goes past these is refused instead of freezing the phone.
export const LIMITS = {
  // Several times what the largest of 2,400 real documents has (14MB of text, 185MB of pictures).
  textBytes: 64 * 1024 * 1024,
  pictureBytes: 512 * 1024 * 1024,
  onePicture: 128 * 1024 * 1024,
  tableCells: 200_000, // in one document
  tableGrid: 2_000_000, // rows times columns, of all its tables
  tableRows: 20_000,
  tableColumns: 1000,
  numberStart: 1_000_000,
  depth: 32, // tables and text boxes inside each other
};

export const TO_RIGHT = "\u0019";

export class JhwpError extends Error {
  // handOff: another engine should simply take over, as with a password.
  constructor(message, { handOff = false } = {}) {
    super(message);
    this.handOff = handOff;
  }
}

export const text = value => ({ type: "text", text: value });
export const paragraph = inlines => ({ type: "paragraph", inlines });
export const placeholder = what => ({ type: "placeholder", what });

// Visits every paragraph and object in reading order. A paragraph comes before
// what is anchored in it. visit(node, place), place being "body", "note", "memo" or "margin".
export function walk(doc, visit) {
  const blocks = (list, place) => {
    for (const p of list) {
      visit(p, place);
      for (const inline of p.inlines) {
        if (inline.type === "text") continue;
        visit(inline, place);
        const inner = inline.type !== "note" ? place : inline.kind === "memo" ? "memo" : "note";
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
