// Characters only Hangul's own fonts (or Wingdings) can draw, as ordinary Unicode.
// The meanings follow rhwp (MIT), which checked them against Hangul's own output.
const SIGNS = new Map([
  // Wingdings, kept by Hangul at U+F000 + code
  [0xf022, "✂"], [0xf036, "⌛"], [0xf045, "☜"], [0xf046, "☞"], [0xf047, "☝"], [0xf048, "☟"], [0xf04a, "☺"],
  [0xf04e, "☠"], [0xf052, "☼"], [0xf054, "❄"], [0xf058, "✠"], [0xf059, "✡"],
  [0xf06c, "●"], [0xf06d, "❍"], [0xf06e, "■"], [0xf06f, "□"], [0xf070, "□"], [0xf071, "❑"], [0xf072, "❒"],
  [0xf073, "◆"], [0xf074, "◆"], [0xf075, "◆"], [0xf076, "❖"], [0xf077, "◆"],
  [0xf09e, "·"], [0xf09f, "•"], [0xf0a0, "·"], [0xf0a1, "○"], [0xf0a2, "○"], [0xf0a3, "○"], [0xf0a4, "◉"], [0xf0a5, "◎"],
  [0xf0a7, "▪"], [0xf0a8, "□"], [0xf0aa, "✦"], [0xf0ab, "★"], [0xf0ac, "✶"], [0xf0ad, "✴"], [0xf0ae, "✹"],
  [0xf0d8, "➢"], [0xf0e7, "←"], [0xf0e8, "➔"], [0xf0ef, "⇦"], [0xf0f0, "⇨"], [0xf0f1, "⇧"], [0xf0f2, "⇩"],
  [0xf0fa, "▭"], [0xf0fb, "✗"], [0xf0fc, "✔"], [0xf0fd, "☒"], [0xf0fe, "☑"],
  // Hangul's own
  [0xf003b, "↓"], [0xf0090, "✺"], [0xf00da, "▸"], [0xf00e1, "㊞"], [0xf012b, "(인)"], [0xf02ec, "◇"], [0xf02ef, "·"], [0xf02fb, "▸"],
  [0xf02fc, "►"], [0xf031c, "■"], [0xf03a0, "↵"], [0xf03a7, "⊟"], [0xf03a8, "⊞"], [0xf03c5, "□"], [0xf03da, "□"],
  [0xf03ef, "한"], [0xf03f0, "글"], [0xf03f1, "과"], [0xf03f2, "컴"], [0xf03f3, "퓨"], [0xf03f4, "터"], [0xf03ff, "□"],
  [0xf0806, "┌"], [0xf0807, "┬"], [0xf0808, "┐"], [0xf0809, "├"], [0xf080a, "┼"], [0xf080b, "┤"], [0xf080c, "└"], [0xf080d, "┴"], [0xf080e, "┘"], [0xf080f, "─"], [0xf0810, "│"],
  [0xf0811, "┌"], [0xf0812, "┬"], [0xf0813, "┐"], [0xf0814, "├"], [0xf0815, "┼"], [0xf0816, "┤"], [0xf0817, "└"],
  [0xf0818, "┴"], [0xf0819, "┘"], [0xf081a, "─"], [0xf081b, "│"], [0xf081c, "┈"], [0xf0827, "═"], [0xf0832, "═"],
  [0xf0848, "━"], [0xf0854, "『"], [0xf0855, "』"],
]);
for (let n = 0; n <= 10; n++) {
  SIGNS.set(0xf080 + n, n ? String.fromCharCode(0x245f + n) : "⓪");
  SIGNS.set(0xf08b + n, n ? String.fromCharCode(0x2775 + n) : "⓿");
  if (n < 10) SIGNS.set(0xf0288 + n, n ? String.fromCharCode(0x245f + n) : "⓪");
}

const PRIVATE = /[\ue000-\uf8ff]|[\u{f0000}-\u{10ffff}]/u;
// iPhone draws these as coloured pictures unless told they are text.
const PICTURE_LIKE = /[\u00a9-\u3299](?<=\p{Emoji})(?![\ufe0e\ufe0f])/gu;

// Parts of a line: strings, and { shape, text } for numbers Hangul draws in a box.
export function parts(text) {
  const out = [""];
  const add = s => (typeof out.at(-1) === "string" ? out[out.length - 1] += s : out.push(s));
  if (!PRIVATE.test(text)) add(text);
  else {
    for (const c of text) {
      const at = c.codePointAt(0);
      if (at >= 0xf02b0 && at <= 0xf02c4) out.push({ shape: "box", text: String(at - 0xf02b0) });
      else if (at >= 0xf02ce && at <= 0xf02e1) out.push({ shape: "box-fill", text: String(at - 0xf02cd) });
      else add(SIGNS.get(at) ?? c);
    }
  }
  return out.filter(Boolean).map(part => (typeof part === "string" ? part.replace(PICTURE_LIKE, "$&\ufe0e") : part));
}

// A number typed over itself is kept as one private character per digit, in blocks
// that also say which frame it has. null when the text is not such a number.
const BLOCKS = [[0xf0288, "circle"], [0xf029c, "circle-fill"], [0xf02b9, "box"], [0xf02d6, "box-fill"]];
export function framedNumber(text) {
  const chars = [...text].map(c => c.codePointAt(0));
  if (chars.length === 3 && chars.every(c => c > 0xf0490 && c <= 0xf04ad)) {
    return { shape: "circle", text: chars.sort((a, b) => a - b).map((c, i) => c - [0xf0490, 0xf049a, 0xf04a4][i]).join("") };
  }
  if (chars.length !== 2) return null;
  const [tens, ones] = chars.sort((a, b) => a - b);
  for (const [base, shape] of BLOCKS) {
    if (tens > base && tens <= base + 9 && ones >= base + 10 && ones <= base + 19) return { shape, text: `${tens - base}${ones - base - 10}` };
  }
  return null;
}
