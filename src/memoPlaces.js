// Under which page each memo belongs, for pages that another engine drew without them.
const LETTERS = /[^\p{L}\p{N}]/gu;
const NEAR = 12; // pages the two engines may differ by

// found is what jhwp.memos gives; drawn(i) is the text of a page. Yields [memo, page] in
// reading order, page being null when it cannot be told, and nothing after each piece of
// work, so that the caller can let the screen breathe.
export function* findPlaces({ text, pages, memos }, count, drawn) {
  const agreed = pages === count; // both engines cut the document alike
  const texts = [];
  const textOf = i => (texts[i] ??= drawn(i).replace(LETTERS, ""));
  let all = null; // { text, starts } of the whole document as it is drawn

  // The page of the letters `marks` in what stands from one place of the document to
  // another. Words said more than once count when both engines say them equally often.
  const locate = (from, to, marks) => {
    from = Math.max(0, from);
    const words = text.slice(from, to);
    if (words.length < 2 || marks.some(mark => mark < from || mark >= from + words.length)) return null;
    const own = hits(text, words);
    const there = hits(all.text, words);
    const pagesOf = hit => marks.map(mark => all.starts.findLastIndex(start => start <= hit + mark - from));
    const on = new Set(own.length === there.length ? pagesOf(there[own.indexOf(from)]) : own.length === 1 ? there.flatMap(pagesOf) : []);
    return on.size === 1 ? [...on][0] : null;
  };

  for (const memo of memos) {
    const { page, start, at, end } = memo;
    // The words of its paragraph before it, or else those after it.
    const own = at > start ? [Math.max(start, at - 14), at] : [at, Math.min(end, at + 14)];
    const words = text.slice(...own);
    let place = null;
    if (agreed && (words.length < 2 || textOf(page).includes(words))) place = page;
    if (place === null) {
      for (let i = 0; !all && i < count; i++) { textOf(i); yield; }
      if (!all) {
        all = { text: texts.join(""), starts: [] };
        for (let i = 0, sum = 0; i < count; sum += texts[i++].length) all.starts.push(sum);
      }
      const marks = at > start ? [at - 1] : end > at ? [at] : [at - 1, at];
      place = locate(...own, marks) ?? locate(at - 14, at + 14, marks) ?? locate(at - 40, at + 1, marks); // or what is around it
      if (place === null && page !== null && words.length > 1) {
        const near = texts.flatMap((said, i) => (Math.abs(i - page) <= NEAR && said.includes(words) ? [i] : []));
        if (near.length === 1) place = near[0];
      }
      if (place === null && agreed) place = page;
    }
    yield [memo, place];
  }
}

const MANY = 10_000; // a word this common tells nothing
function hits(text, words) {
  const out = [];
  for (let at = text.indexOf(words); at >= 0 && out.length < MANY; at = text.indexOf(words, at + 1)) out.push(at);
  return out;
}
