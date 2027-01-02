// Numbers and bullets that Hangul generates in front of paragraphs.

const SYLLABLES = [0, 4, 8, 13, 18, 20].flatMap(vowel => // 가 나 다 … 거 너 더 …
  [0, 2, 3, 5, 6, 7, 9, 11, 12, 14, 15, 16, 17, 18].map(first => String.fromCharCode(0xac00 + (first * 21 + vowel) * 28)));
const JAMO = [..."ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ"];
const from = (list, n) => list[(n - 1) % list.length];
const code = (first, count, n) => (n >= 1 && n <= count ? String.fromCodePoint(first + n - 1) : null);

function roman(n) {
  let out = "";
  for (const [value, sign] of [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]) {
    while (n >= value) { out += sign; n -= value; }
  }
  return out;
}

const SIGNS = 3999; // past this, Roman numbers and repeated letters are only digits
const upTo = (most, format) => n => (n <= most ? format(n) : String(n));
const letters = n => String.fromCharCode(65 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));

// 21 -> 二十一 with the ten digits and 십, 백, 천 of the given script.
function reading(n, digits, units) {
  if (n < 1 || n > 9999) return String(n);
  return [...String(n)].map((d, i, all) => {
    const unit = units[all.length - 1 - i];
    return d === "0" ? "" : (d === "1" && unit ? "" : digits[d]) + unit;
  }).join("");
}

const FORMATS = {
  DIGIT: String,
  CIRCLED_DIGIT: n => code(0x2460, 20, n) ?? code(0x3251, 15, n - 20) ?? code(0x32b1, 15, n - 35),
  ROMAN_CAPITAL: upTo(SIGNS, roman),
  ROMAN_SMALL: upTo(SIGNS, n => roman(n).toLowerCase()),
  LATIN_CAPITAL: upTo(SIGNS, letters),
  LATIN_SMALL: upTo(SIGNS, n => letters(n).toLowerCase()),
  CIRCLED_LATIN_CAPITAL: n => code(0x24b6, 26, n),
  CIRCLED_LATIN_SMALL: n => code(0x24d0, 26, n),
  HANGUL_SYLLABLE: n => from(SYLLABLES, n),
  CIRCLED_HANGUL_SYLLABLE: n => code(0x326e, 14, n),
  HANGUL_JAMO: n => from(JAMO, n),
  CIRCLED_HANGUL_JAMO: n => code(0x3260, 14, n),
  HANGUL_PHONETIC: n => reading(n, "영일이삼사오육칠팔구", ["", "십", "백", "천"]),
  IDEOGRAPH: n => reading(n, "〇一二三四五六七八九", ["", "十", "百", "千"]),
  CIRCLED_IDEOGRAPH: n => code(0x3280, 10, n),
};

export const formatNumber = (n, format) => (n >= 1 ? (FORMATS[format] ?? String)(n) : null) ?? `(${n})`;

// One list definition and how far it has counted. levels: { start, format, text }[],
// text being a template in which ^1 … ^9 stand for the number of that level.
export const LEVELS = 10;
export function createCounter(levels) {
  const counts = [];
  return level => {
    const own = levels[level];
    if (!own) return "";
    // A level that was skipped counts as used: after "1)" alone the level above goes on with "나."
    for (let i = 0; i < level; i++) counts[i] ??= levels[i]?.start ?? 1;
    counts[level] = counts[level] === undefined ? own.start : counts[level] + 1;
    counts.length = level + 1; // deeper levels start over
    const show = i => formatNumber(counts[i] ?? levels[i]?.start ?? 1, levels[i]?.format);
    const path = () => levels.slice(0, level + 1).map((_, i) => show(i)).join(".");
    return own.text.replace(/\^([1-9nN])/g, (_, which) =>
      (which === "n" ? path() : which === "N" ? `${path()}.` : show(which - 1)));
  };
}
