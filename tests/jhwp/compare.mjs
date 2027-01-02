// Compares what two engines read from one document: text lost, repeated or moved,
// and the number of tables and pictures.
import { walk } from "../../src/jhwp/model.js";

// Spaces differ between engines without meaning anything; generated numbers are
// kept apart as "marker" in the model and never reach this text.
const normal = s => s.normalize("NFC").replace(/[\s\u00a0\u200b\u3000\ufeff\ufffc]+/g, "");

export function outline(doc) {
  let start = 0; // the line of the last paragraph that stands in the body itself
  const out = { lines: { body: [], note: [], memo: [], margin: [] }, tables: 0, images: 0, textboxes: 0, placeholders: {} };
  walk(doc, (node, place) => {
    if (node.type === "paragraph") {
      const line = normal(node.inlines.map(i => (i.type === "text" ? i.text : "")).join(""));
      // A paragraph cut at the end of a page is still one.
      if (node.continued) out.lines.body[start] += line;
      else if (line || node.page !== undefined) {
        if (node.page !== undefined) start = out.lines.body.length;
        out.lines[place].push(line);
      }
    } else if (node.type === "table") out.tables++;
    else if (node.type === "image") out.images++;
    else if (node.type === "textbox") out.textboxes++;
    else if (node.type === "placeholder") out.placeholders[node.what] = (out.placeholders[node.what] ?? 0) + 1;
  });
  for (const place in out.lines) out.lines[place] = out.lines[place].filter(Boolean);
  return out;
}

const size = list => list.reduce((n, s) => n + s.length, 0);

// { total, missing, extra, moved } in characters.
export function compareLines(want, got) {
  const places = new Map();
  got.forEach((line, i) => places.has(line) ? places.get(line).push(i) : places.set(line, [i]));
  const lost = [];
  const matched = [];
  for (const line of want) {
    const at = places.get(line)?.shift();
    if (at === undefined) lost.push(line);
    else matched.push([at, line.length]);
  }
  const extra = [...places].flatMap(([line, left]) => left.map(at => [at, line])).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  // Lines split, joined or slightly different: count only the characters that differ.
  const same = commonLength(lost.join(""), extra.join(""));
  return { total: size(want), missing: size(lost) - same, extra: size(extra) - same, moved: outOfOrder(matched) };
}

// Longest common subsequence; 0 when too long to work out, which overstates the loss.
function commonLength(a, b) {
  if (!a || !b || a.length * b.length > 2e8) return 0;
  const row = new Uint32Array(b.length + 1);
  for (let i = 0; i < a.length; i++) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = a[i] === b[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
      diagonal = above;
    }
  }
  return row[b.length];
}

// Characters outside the longest run of lines that kept their order.
function outOfOrder(matched) {
  const ends = [];
  for (const [at] of matched) {
    let low = 0, high = ends.length;
    while (low < high) { const mid = (low + high) >> 1; if (ends[mid] < at) low = mid + 1; else high = mid; }
    ends[low] = at;
  }
  const lines = matched.length - ends.length;
  return matched.length ? Math.round(lines * size(matched.map(m => ({ length: m[1] }))) / matched.length) : 0;
}

// Documents that lost more than the limit of their own text, worst first: a whole lost
// document can hide in the total. rows: [name, { total, missing }][]. Nothing is left out
// for being short, so total has to be shown next to the share.
export const overLimit = (rows, limit = 0.01) => rows
  .filter(([, r]) => r.missing > r.total * limit)
  .sort(([, a], [, b]) => b.missing / b.total - a.missing / a.total || b.missing - a.missing);

export function compare(want, got) {
  const [a, b] = [outline(want), outline(got)];
  return {
    ...Object.fromEntries(Object.keys(a.lines).map(place => [place, compareLines(a.lines[place], b.lines[place])])),
    tables: [a.tables, b.tables],
    images: [a.images, b.images],
  };
}
