// Where the pages of the original begin, from the line positions Hangul saved with the
// text. Nothing is laid out here: a line that stands higher than the one before it is on
// the next page. Only tables that run over pages have to be worked out.
//
// Section { height, number, paragraphs: Fact[] }   height of the text area, in any unit;
//   number is the page number it starts with, 0 to go on counting
// Fact    { starts?: "page" | "column", columns?, number?, lines: Line[], tables: Table[] }
//   columns and number are changes that come with the paragraph
// Line    { at, size, char }   top, height (0: never laid out) and first character
// Table   { height, rows: { height, pieces? }[], split: "cell" | "row" | "none", inLine, offset }
//   pieces are the heights of a row on each page it runs over, known from cells whose
//   lines begin at the top again

const FAR = 200; // pages one table may cover; more is a damaged measurement

// Returns null when the saved positions are missing or cannot be trusted. Otherwise
// { numbers, starts }: the printed number of every page, and for every section its
// paragraphs' { page, cuts: { char, page }[], end? }. end is the page a table ends on.
export function findPages(sections) {
  const all = sections.flatMap(section => section.paragraphs);
  const unknown = all.filter(p => !p.lines.some(line => line.size > 0)).length;
  if (!all.length || unknown > all.length * .02) return null;
  // Close calls about tables are judged strictly and loosely: where the two differ, the
  // count would be a guess.
  const [one, other] = [{ slack: 1.005, more: 1.25 }, { slack: 1.03, more: 1.4 }].map(how => count(sections, how));
  if (one.doubts > Math.max(1, one.total / 30)) return null;
  return one.total === other.total && one.numbers.every((n, i) => n === other.numbers[i]) ? one : null;
}

function count(sections, how) {
  const numbers = [];
  const starts = [];
  let page = -1;
  const changes = [];
  let doubts = 0; // tables after which the text does not go on where they should have ended
  const check = (end, at, height) => { if (end > height && gap(end - at, height) > height * .1) doubts++; };
  for (const { height, number, paragraphs } of sections) {
    page++;
    if (number) changes.push([page, number]);
    const list = [];
    starts.push(list);
    let columns = 1, column = 0;
    let last = null; // the line before this one
    let table = null; // { reach, least, height, owner } of tables after that line
    const go = pages => {
      const to = column + Math.min(Math.max(pages, 0), FAR);
      page += Math.floor(to / columns);
      column = to % columns;
    };
    const leave = (pages, at) => { // past the tables, on to what follows them
      if (at !== undefined) check(table.reach, at, height);
      const from = page;
      go(pages);
      const end = from + Math.min(page - from, Math.ceil(table.reach / height - .01) - 1);
      if (end > table.owner.page) table.owner.end = end;
      table = null;
    };
    const finish = () => { // nothing follows the tables on their last page
      if (table) leave(table.reach > height * 1.01 ? Math.ceil(table.reach / height - .01) - 1 : 0);
    };
    const reach = (from, tables) => tables.reduce((y, t) => {
      const top = Math.floor(y / height) * height;
      return top + flow(t, y - top + Math.max(0, t.offset), height, how);
    }, from);
    const least = (from, tables) => from + tables.reduce((sum, t) => sum + t.height + Math.max(0, t.offset), 0);

    paragraphs.forEach((p, index) => {
      if (index && p.starts === "page") { finish(); page++; column = 0; last = null; }
      else if (index && p.starts === "column") { finish(); go(1); last = null; }
      if (p.columns) { columns = p.columns; column = 0; }
      const out = { page, cuts: [] };
      let begun = false;
      const begin = line => {
        if (begun && page !== out.cuts.at(-1)?.page && page !== out.page) out.cuts.push({ char: line.char, page });
        if (!begun) out.page = page;
        begun = true;
      };
      const own = p.tables.filter(t => !t.inLine);
      let below = own; // tables that stand under the line they belong to
      for (const line of p.lines) {
        if (!(line.size > 0)) continue;
        if (!begun && own.length) {
          // The tables may also stand between this line and the one before.
          const before = table?.reach ?? (last ? last.at + last.size : 0);
          const ends = [reach(before, own), least(before, own)].sort((a, b) => gap(a - line.at, height) - gap(b - line.at, height));
          if (gap(ends[0] - line.at, height) < gap(before - line.at, height) - height * .01) {
            out.page = page;
            begun = true;
            // Standing right below them means nothing moved to another page.
            const stayed = last && line.at > last.at && Math.abs(last.at + last.size + least(0, own) - line.at) < height * .03;
            if (!stayed) go(Math.round((ends[0] - line.at) / height));
            check(ends[0], line.at, height);
            if (page > out.page) out.end = page;
            below = [];
            [table, last] = [null, line];
            continue;
          }
        }
        // Exactly where it stands if nothing moved to another page.
        if (table?.whole && last && line.at >= last.at && Math.abs(line.at - table.least) < height * .03) table = null;
        if (table && line.at >= last.at && line.at - last.at < Math.min(last.size * 3, table.height / 2)) table = null; // it stood above after all
        if (table) leave(Math.max(Math.round((table.reach - line.at) / height), higher(line, last, height) || table.least - line.at > height * .1 ? 1 : 0), line.at);
        else if (last && (higher(line, last, height) || (line.at === last.at && last.size > height * .3))) go(1);
        last = line;
        begin(line);
      }
      if (below.length) {
        const from = last ? last.at : 0;
        table = { reach: reach(from, below), least: least(from, below), height: below.reduce((sum, t) => sum + t.height, 0), whole: below.every(t => isWhole(t, how)), owner: out };
      } else {
        const tall = p.tables.find(t => t.inLine && t.split !== "none" && t.height > height * .85);
        if (tall && last && last.at + last.size > height * 1.03) table = { reach: reach(last.at, [{ ...tall, offset: 0 }]), least: last.at + last.size, height: tall.height, owner: out };
      }
      if (p.number) changes.push([out.page, p.number]);
      list.push(out);
    });
    finish();
  }
  for (let i = 0, from = [0, 1], next = 0; i <= page; i++) {
    while (next < changes.length && changes[next][0] <= i) from = changes[next++];
    numbers.push(from[1] + i - from[0]);
  }
  return { total: page + 1, numbers, starts, doubts };
}

// Near the bottom Hangul squeezes lines in, a little higher than the one before.
const higher = (line, last, height) => line.at < last.at - (line.at < height / 2 ? 0 : last.size);
// Distance between two places, whatever pages they are on.
const gap = (distance, height) => { const rest = ((distance % height) + height) % height; return Math.min(rest, height - rest); };

// The height saved for a table that was cut is only that of its first part.
const isWhole = ({ height, rows }, { more }) => !rows.some(row => row.pieces) && rows.reduce((sum, row) => sum + row.height, 0) <= height * more;

// How far a table reaches from `at`, whole pages counted as `height` each.
function flow(table, at, height, how) {
  const { height: stated, rows, split, inLine } = table;
  const whole = isWhole(table, how);
  if (whole && at + stated <= height * how.slack) return at + stated;
  if (split === "none" || (whole && inLine && stated < height)) return at + stated > height * 1.02 ? height + stated : at + stated;
  const scale = whole ? stated / (rows.reduce((sum, row) => sum + row.height, 0) || stated) : 1;
  let y = at, pages = 0;
  for (const row of rows) {
    // A page is only left when it is well filled; other jumps are positions never updated.
    if (row.pieces?.slice(0, -1).every((piece, i) => piece + (i ? 0 : y) > height * .5)) {
      pages += row.pieces.length - 1;
      y = row.pieces.at(-1);
      continue;
    }
    if (y + row.height * scale > height * how.slack && y > 0) { pages++; y = 0; }
    y += row.height * scale;
  }
  return Math.min(pages, FAR) * height + y;
}
