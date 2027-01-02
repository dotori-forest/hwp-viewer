// The document model -> HTML that flows with the width of the screen. Everything a
// document says goes in through the DOM API as text, never as markup.
import { TO_RIGHT } from "./model.js";
import { framedNumber, parts } from "./symbols.js";

const MISSING = { equation: "수식", chart: "차트", ole: "지원하지 않는 그림", video: "동영상", drawing: "지원하지 않는 그림", picture: "지원하지 않는 그림" };
const NOTES = { footnote: "각주", endnote: "미주" };
// Letters in a table are 15px, or smaller down to 12px when that makes it fit a phone.
const PHONE = 29; // what fits across a phone then, in em
const LEAST = 1.3; // em an empty row keeps, so that it still looks like one
const ROOM = .15; // em above and below the text of a cell; also in jhwp.css
const SPACE = .5; // em a typed space has on paper
const LINE = 1.6; // line height where the document says nothing; also in jhwp.css

const make = (tag, className, ...content) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.append(...content);
  return el;
};
// "1. ", "가) ", "□ ", "** " at the start of a line, with the space after it.
const BULLET = /^(?:\*{1,3}|[^\p{L}\p{N}\s"'“‘([{<〈《「『【*~+=]|[ㅇoO]|[①-⑳㉠-㉻]|[([<]?(?:\d{1,2}|[가-하]|[a-zA-Z])[.)\]>])\s+/u;
const clamp = (low, value, high) => Math.min(high, Math.max(low, value));
const em = value => `${Math.round(value * 100) / 100}em`;

// ---------- what a part of the document holds ----------
const hasText = p => p.inlines.some(i => i.type !== "text" ? i.type !== "table" || i.cells.length : i.text.trim());
const plain = i => i.type === "placeholder" && i.plain && !i.caption?.length;
const isBlank = p => !p.marker && p.inlines.every(i =>
  (i.type === "text" ? !i.text.trim() : i.type === "textbox" ? !i.caption?.length && i.blocks.every(isBlank) : plain(i)));
const allBlank = blocks => blocks.every(isBlank);

// Rough width in em: Hangul and Chinese characters 1, the rest about half.
const widthOf = text => {
  let sum = 0;
  for (const c of text) sum += c > "\u00a0" ? 1 : /[ .,:;'|!()[\]{}]/.test(c) ? .32 : .58;
  return sum;
};

// How large letters are drawn, 1 being the usual size. Extremes are drawn in.
const sizeIn = (style, base, inTable) => clamp(.8, (style?.size ?? base) / base, inTable ? 1.5 : 2.4);

// { word, line, length }: the widest word and line in em and the amount of text.
function measure(blocks, base) {
  const out = { word: 0, line: 0, length: 0 };
  const grow = (word, line = word) => { out.word = Math.max(out.word, word); out.line = Math.max(out.line, line); };
  for (const p of blocks) {
    let text = p.marker ? `${p.marker} ` : "";
    let big = 0; // the largest letters of the paragraph
    for (const i of p.inlines) {
      if (i.type === "text" || i.type === "number" || i.type === "control") {
        text += i.text;
        if (i.text.trim()) big = Math.max(big, sizeIn(i.style, base, true) * (i.style?.bold ? 1.06 : 1));
      }
      else if (i.type === "note") text += "0";
      else if (i.type === "placeholder" && !plain(i)) text += "[수식]";
      else if (i.type === "image") grow(Math.min(i.width / 11, 10));
      else if (i.type === "table") grow(i.cells.length > 1 ? 14 : 8, 20);
      else if (i.type === "textbox") { const inner = measure(i.blocks, base); grow(inner.word, inner.line); out.length += inner.length; }
    }
    out.length += text.length;
    for (const line of text.split("\n")) grow(Math.max(...line.split(/\s+/).map(widthOf)) * (big || 1), widthOf(line.trim()) * (big || 1));
  }
  return out;
}

// The size most of the text has, in and outside tables: 1em in each.
function usualSizes(doc) {
  const seen = { body: new Map(), table: new Map() };
  let serif = 0, letters = 0;
  const count = (blocks, place) => {
    for (const p of blocks) for (const i of p.inlines) {
      if (i.type === "text") {
        letters += i.text.length;
        if (i.style?.serif) serif += i.text.length;
        if (i.style?.size) seen[place].set(i.style.size, (seen[place].get(i.style.size) ?? 0) + i.text.trim().length);
      } else if (i.type === "table") for (const cell of i.cells) count(cell.blocks, i.cells.length > 1 ? "table" : place);
      else if (i.type === "textbox") count(i.blocks, place);
    }
  };
  for (const section of doc.sections) count(section.blocks, "body");
  const most = map => [...map].reduce((best, next) => (next[1] > best[1] ? next : best), [0, 0])[0];
  const body = most(seen.body) || most(seen.table) || 10;
  return { body, table: most(seen.table) || body, serif, mostlySerif: serif > letters / 2 };
}

// ---------- colours ----------
const light = hex => {
  const [r, g, b] = [1, 3, 5].map(at => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2);
  return .2126 * r + .7152 * g + .0722 * b;
};
const contrast = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
// The document's colour if it can be read on its background, or black or white.
function readable(color, background) {
  if (color && contrast(color, background) >= 3) return color;
  return light(background) < .22 ? "#ffffff" : null;
}

// ---------- the document ----------
export function render(doc, { scroller = null } = {}) {
  const sizes = usualSizes(doc);
  const missing = {};
  const pictures = createPictures(doc.images, scroller);
  const element = make("div", "jhwp");
  element.classList.toggle("jhwp-serif", sizes.mostlySerif);
  const body = { base: sizes.body, paper: "#ffffff", table: false };
  const memos = { all: 0, here: [] }; // here are those of the sheet being made
  // Tables that may not fit say so at the edge that has more.
  const edge = scroller => scroller.parentElement.classList.toggle("jhwp-more", scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 2);
  const edges = new ResizeObserver(entries => entries.forEach(entry => edge(entry.target)));

  const mark = what => {
    missing[what] = (missing[what] ?? 0) + 1;
    return make("span", "jhwp-missing", `[${MISSING[what]}]`);
  };

  // The space between paragraphs is what the document says, empty lines included.
  function blocks(list, parent, look) {
    const inEm = points => points / look.base;
    let space = 0; // above what comes next
    let frame = null; // { style, el } of the paragraphs framed together
    const addTo = (target, el) => {
      const above = clamp(0, space, 4);
      if (above && target.lastChild) el.style.marginTop = em(above / (Number.parseFloat(el.style.fontSize) || 1));
      space = 0;
      target.append(el);
    };
    for (const p of list) {
      const { before = 0, after = 0, frame: around } = p.style ?? {};
      if (!p.continued) space += inEm(before);
      if (isBlank(p)) {
        const size = p.inlines.find(i => i.style?.size)?.style.size ?? p.size ?? look.base;
        space += inEm(size) * lineOf(p.style, size);
      } else {
        if (!around) frame = null;
        else if (!frame || frame.style !== around || !(around.connect || space < .05)) {
          frame = { style: around, el: make("div", "jhwp-box") };
          dress(frame.el, around, look);
          addTo(parent, frame.el);
        }
        paragraph(p, el => addTo(frame?.el ?? parent, el), frame ? inside(look, around.fill) : look);
      }
      space += inEm(after);
    }
  }
  const lineOf = (style, size) => clamp(1.15, style?.lineHeight ? style.lineHeight / size : Math.min(style?.line ?? LINE, 2), 2.4);

  function paragraph(p, add, look) {
    const length = p.inlines.reduce((n, i) => n + (i.type === "text" ? i.text.trim().length : 0), 0);
    const heading = p.style?.outline !== undefined && length > 0 && length <= 60 && !look.table && !p.continued;
    let line = null;
    let drawn = false;
    const start = () => {
      if (line) return line;
      line = make(heading ? `h${Math.min(6, p.style.outline + 2)}` : "p", "jhwp-p");
      if (p.style?.align) line.classList.add(`jhwp-${p.style.align}`);
      const height = lineOf(p.style, p.inlines.find(i => i.style?.size)?.style.size ?? look.base);
      if (Math.abs(height - LINE) > .02) {
        line.style.lineHeight = Math.round(height * 100) / 100;
        line.style.setProperty("--jhwp-line", line.style.lineHeight);
      }
      return line;
    };
    const finish = () => {
      if (!line) return;
      // Spaces left over around a table or picture are not a line of their own.
      if (line.textContent.trim() || line.querySelector("img, .jhwp-picture")) { rightColumn(line); add(line); }
      line = null;
    };
    // What floats beside the text must not cut a sentence in two: it follows the paragraph.
    const floating = [];
    const block = (el, i) => {
      if (!el) return;
      if (i.inLine === false && line) return !onlyMarker(line) && line.textContent.trim() ? floating.push(el) : add(el);
      finish();
      add(el);
    };

    look = { ...look, align: p.style?.align, fit: look.table ? null : fitting(p, look) };
    const bullet = indent(p, start, look);
    for (const i of p.inlines) {
      if (i.type === "text" && bullet?.inline === i) {
        const sign = make("span", "jhwp-typed");
        hanging(sign, bullet.width);
        start().append(sign);
        addText({ ...i, text: bullet.text }, sign, look);
        addText({ ...i, text: i.text.trimStart().slice(bullet.text.length) }, line, look);
      } else if (i.type === "text") addText(i, start(), look);
      else if (i.type === "number") start().append(make("span", "jhwp-number", i.text));
      else if (i.type === "control") start().append(control(i));
      else if (i.type === "note" && i.kind === "memo") start().append(memo(i));
      else if (i.type === "note") start().append(make("sup", "jhwp-missing", `[${NOTES[i.kind]}${i.number ? ` ${i.number}` : ""}]`));
      else if (i.type === "image") {
        const el = picture(i, look);
        if (i.inLine && !i.caption?.length) start().append(el);
        else block(captioned(el, i, look), i);
      } else if (i.type === "table") block(captioned(table(i, look), i, look), i);
      else if (i.type === "textbox") block(captioned(allBlank(i.blocks) ? null : box(i.blocks, i, look), i, look), i);
      else if (i.type === "placeholder") {
        if (i.what === "equation") start().append(mark("equation"));
        else if (i.what !== "drawing") block(captioned(make("p", "jhwp-p", mark(i.what)), i, look), { inLine: false });
        else if (!plain(i)) { // one mark for a picture made of many pieces
          const el = drawn ? null : make("p", "jhwp-p", mark("drawing"));
          drawn = true;
          if (el || i.caption?.length) block(captioned(el, i, look), { inLine: false });
        }
      }
    }
    finish();
    floating.forEach(add);
  }

  // Large letters get smaller, as far as needed for a title to stay on one line.
  function fitting(p, look) {
    let line = 0;
    for (const i of p.inlines) if (i.type === "text") line += widthOf(i.text) * sizeIn(i.style, look.base, false) * (i.style?.bold ? 1.06 : 1);
    return line < 45 ? line : null;
  }

  // Returns the typed bullet, which gets a width of its own. What starts with a number or
  // a bullet hangs, so the following lines stand under the text and not under the bullet.
  function indent(p, start, look) {
    const { left = 0, indent: first = 0, align } = p.style ?? {};
    const index = p.inlines.findIndex(i => (i.type !== "text" && i.kind !== "memo") || i.text?.trim());
    const lead = index >= 0 && p.inlines[index].type === "text" ? p.inlines[index].text : "";
    const spaces = p.inlines.slice(0, Math.max(index, 0)).map(i => i.text ?? "").join("").length + (lead.length - lead.trimStart().length);
    let size = 1;
    if (p.marker) {
      // It looks like the text it stands before.
      const style = p.inlines.find(i => i.type === "text" && i.text.trim())?.style;
      const marker = make("span", "jhwp-marker");
      addText({ text: p.marker, style: style && { size: style.size, bold: style.bold, color: style.color } }, marker, look);
      marker.append(" ");
      size = sizeIn(style, look.base, look.table);
      if (!align) hanging(marker, size * widthOf(p.marker) + .35);
      start().append(marker);
    }
    if (align && align !== "justify") return null;
    const typed = p.marker || p.continued ? null : lead.trimStart().match(BULLET)?.[0];
    const bullet = p.marker ?? typed;
    // Spaces typed before a bullet move all of its text, others the first line only. The
    // document's own hanging is used unless the bullet itself needs more.
    const gap = spaces * SPACE;
    const said = clamp(0, -first / look.base - (bullet ? gap : 0), 2);
    const hang = bullet ? Math.max(said, size * widthOf(bullet.trim()) + (said ? .1 : .35)) : said;
    const before = clamp(0, left / look.base + (bullet ? gap : 0), look.table ? .8 : 2.4);
    const opening = bullet || p.continued ? 0 : clamp(0, Math.max(0, first / look.base) + gap, 2.4);
    const own = typed ? { inline: p.inlines[index], text: typed, width: hang } : null;
    if (before + hang < .1 && opening < .1) return own;
    const { style } = start();
    if (before + hang >= .1) style.paddingLeft = em(before + hang);
    if (!bullet && !p.continued && (hang || opening)) style.textIndent = em(opening - hang);
    return own;
  }

  function addText(i, parent, look) {
    // Typed spaces at the start were turned into the indent.
    const text = parent.textContent.trim() && !onlyMarker(parent) ? i.text : i.text.trimStart();
    if (!text) return;
    const style = i.style ?? {};
    const shade = style.background && style.background !== look.paper ? style.background : null;
    const color = readable(style.color, shade ?? look.paper);
    const ratio = sizeIn(style, look.base, look.table);
    const css = {};
    if (Math.abs(ratio - 1) >= .04) css.fontSize = ratio > 1.1 && look.fit > 14
      ? `clamp(1.1em, ${Math.round(9400 / look.fit * ratio) / 100}cqi, ${em(ratio)})` : em(ratio);
    if (style.spacing) css.letterSpacing = em(style.spacing);
    if (color && color !== look.ink) css.color = color;
    if (shade) css.backgroundColor = shade;
    const line = [style.underline && "underline", style.strike && "line-through"].filter(Boolean).join(" ");
    if (line) css.textDecoration = line;
    // Phones have no slanted Hangul; brackets and digits slanted alone would look wrong.
    const slanted = style.italic && /[A-Za-z]/.test(text) && !/[ㄱ-ㆎ가-힣]/.test(text);
    if (slanted) css.fontStyle = "italic";
    const family = !!style.serif === sizes.mostlySerif ? "" : style.serif ? "jhwp-serif" : "jhwp-sans";
    const tag = i.href ? "a" : style.script ?? (style.bold ? "b" : Object.keys(css).length || style.ruby || family ? "span" : null);
    let target = parent;
    if (tag) {
      target = make(tag, [family, style.ruby && "jhwp-ruby"].filter(Boolean).join(" "));
      if (i.href) Object.assign(target, { href: i.href, target: "_blank", rel: "noopener noreferrer" });
      if (style.bold && tag !== "b") css.fontWeight = "700";
      if (style.script) delete css.fontSize;
      Object.assign(target.style, css);
      parent.append(target);
    }
    if (i.shape) target.append(typedOver(i));
    // Where every space is a fixed one, lines would break inside words.
    else appendParts((text.match(/\u00a0/g)?.length ?? 0) > 3 ? text.replaceAll("\u00a0", " ") : text, target);
  }

  // ---------- boxes and tables ----------
  function inside(look, fill) {
    const paper = fill ?? look.paper;
    return { ...look, paper, ink: light(paper) < .22 ? "#ffffff" : undefined };
  }
  // Lines as thick next to the letters as on paper. WebKit draws none at all between the
  // cells of a table when they are .5px on a screen with three dots per px.
  const rule = ({ width, color, shape }, base) =>
    `max(${shape === "double" ? 3 : 1}px, ${Math.round(width / base * 1000) / 1000}em) ${shape ?? "solid"} ${color}`;
  function lines(el, borders, base) {
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const line = borders?.[side.toLowerCase()];
      if (line) el.style[`border${side}`] = rule(line, base);
    }
  }
  // Where the colours are all light or all dark, so that the text can be read on each.
  function shade(el, gradient) {
    if (gradient && new Set(gradient.colors.map(c => light(c) < .22)).size === 1) el.style.backgroundImage = `linear-gradient(${180 - gradient.angle}deg, ${gradient.colors.join(", ")})`;
  }
  function dress(el, { fill, gradient, borders }, look) {
    shade(el, gradient);
    if (borders) el.classList.add("jhwp-line");
    if (fill && fill !== look.paper) el.classList.add("jhwp-filled");
    lines(el, borders, look.base);
    paint(el, look, fill);
  }
  const paint = (el, look, fill) => {
    if (!fill || (fill === look.paper)) return;
    el.style.backgroundColor = fill;
    if (light(fill) < .22) el.style.color = "#ffffff";
    else if (look.ink) el.style.color = "#000000";
  };

  // A box or table keeps its share of the width and its side of the page, unless what it
  // holds needs more room. need is that room in its own em.
  function place(el, { width, place: at }, need, look) {
    const share = width && look.width ? width / look.width : 1;
    if (share > .9) return;
    el.style.width = `clamp(min(100%, ${Math.round(share * 1000) / 10}%), ${em(need)}, 100%)`;
    const side = at ?? look.align;
    if (side === "center" || side === "right") el.style.marginLeft = "auto";
    if (side === "center") el.style.marginRight = "auto";
  }

  // A height on paper, made smaller along with the width; look.scale is the share of the
  // width (in cqi) that one point has. Never more than it is next to letters of this size.
  const tall = (points, base, { scale }, most) => {
    const own = Math.min(points / base, most);
    return scale && own > LEAST ? `clamp(${em(LEAST)}, ${Math.round(points * scale * 100) / 100}cqi, ${em(own)})` : em(own);
  };

  function box(list, { fill, gradient, borders, height = 0, ...size }, look) {
    const el = make("div", "jhwp-box");
    dress(el, { fill, gradient, borders }, look);
    if (height > look.base * 2) { el.classList.add("jhwp-tall"); el.style.minHeight = tall(height, look.base, look, 12); }
    place(el, size, measure(list, look.base).line * 1.06 + 1.6, look);
    const content = el.appendChild(make("div", "jhwp-cell"));
    blocks(list, content, { ...inside(look, fill), width: size.width });
    return el;
  }

  function table(t, look) {
    const filled = t.cells.filter(cell => !allBlank(cell.blocks));
    // Titles are often set in one cell, with thin cells around it as decoration.
    const thin = cell => cell.width < 20 || cell.height < 14;
    if (!filled.length && (t.cells.length < 4 || t.cells.every(thin))) return null;
    const rows = Math.min(t.rows || Infinity, Math.max(...t.cells.map(cell => cell.row)) + 1);
    const cols = Math.max(...t.cells.map(cell => cell.col + cell.colSpan));
    const natural = naturalWidths(t, cols);
    const width = natural.reduce((sum, w) => sum + w, 0);
    if (t.cells.length === 1) {
      const [{ blocks, fill, gradient, borders, height }] = t.cells;
      return box(blocks, { fill, gradient, borders, height, width, place: t.place }, look);
    }

    const title = filled.length === 1 && t.cells.every(cell => cell === filled[0] || cell.width < 20 || (cell.height < 14 && cell.row !== filled[0].row));
    const inner = title ? look : { ...look, table: true, base: sizes.table, fit: null };
    const widths = title ? natural : columnWidths(t, natural);
    const total = widths.reduce((sum, w) => sum + w, 0);
    if (!title) inner.scale = 100 / width * Math.max(1, total / PHONE);
    const el = make("table", "jhwp-table");
    const group = make("colgroup");
    for (const w of widths) {
      const col = make("col");
      col.style.width = `${Math.round(w / total * 1e4) / 100}%`;
      group.append(col);
    }
    const trs = Array.from({ length: rows }, () => make("tr"));
    const heights = new Array(rows).fill(0);
    const wide = !title && total > PHONE;
    for (const cell of t.cells) {
      if (cell.row >= rows) continue;
      const td = make(cell.header ? "th" : "td");
      if (cell.rowSpan > 1) td.rowSpan = Math.min(cell.rowSpan, rows - cell.row);
      else heights[cell.row] = Math.max(heights[cell.row], cell.height);
      if (cell.colSpan > 1) td.colSpan = cell.colSpan;
      if (cell.vertical) td.style.verticalAlign = cell.vertical;
      lines(td, cell.borders, inner.base);
      paint(td, look, cell.fill);
      shade(td, cell.gradient);
      const across = wide && widths.slice(cell.col, cell.col + cell.colSpan).reduce((a, b) => a + b, 0) > PHONE * .8;
      td.className = allBlank(cell.blocks) ? "jhwp-blank" : across ? "" : "jhwp-cell";
      if (td.className !== "jhwp-blank" && !title) for (const [side, room] of [["paddingTop", cell.above], ["paddingBottom", cell.below]]) {
        const own = clamp(.1, room / inner.base, .5);
        if (room !== undefined && Math.abs(own - ROOM) > .03) td.style[side] = em(own);
      }
      // In a table that scrolls, a line across all of it is read without scrolling.
      blocks(cell.blocks, across ? td.appendChild(make("div", "jhwp-cell jhwp-across")) : td, { ...inside(inner, cell.fill), width: cell.width });
      trs[cell.row].append(td);
    }
    // Thin coloured rows are saved without their height; the table's own has it.
    const flat = heights.filter(h => !h).length;
    const rest = (t.height - heights.reduce((a, b) => a + b, 0)) / flat;
    if (flat && rest > 0 && rest < 20) heights.forEach((h, i) => { if (!h) heights[i] = rest; });
    trs.forEach((tr, i) => { if (heights[i] > 0) tr.style.height = tall(heights[i], inner.base, title ? {} : inner, 14); });
    el.append(group, make("tbody", "", ...trs));
    const scroller = make("div", "jhwp-scroll", el);
    if (title) {
      scroller.classList.add("jhwp-title");
      place(scroller, { width, place: t.place }, measure(filled[0].blocks, look.base).line + 2, look);
      return scroller;
    }
    // Its own container: letters as large as the table can have them and still fit.
    el.style.minWidth = em(total);
    el.style.fontSize = `clamp(${wide ? 13.5 : 12}px, ${Math.round(9900 / total) / 100}cqi, 15px)`;
    const outer = make("div", "jhwp-wide", scroller);
    place(outer, { width, place: t.place }, total * .9, look); // in em of the text, a little larger
    if (wide) { scroller.tabIndex = 0; scroller.setAttribute("role", "region"); scroller.setAttribute("aria-label", "옆으로 넘겨 보는 표"); }
    if (total > PHONE * .8) {
      edges.observe(scroller);
      scroller.addEventListener("scroll", () => edge(scroller), { passive: true });
    }
    return outer;
  }

  // The width of every column on paper.
  function naturalWidths(t, cols) {
    const out = new Array(cols).fill(0);
    for (const cell of t.cells) if (cell.colSpan === 1) out[cell.col] = Math.max(out[cell.col], cell.width);
    for (const cell of [...t.cells].sort((a, b) => a.colSpan - b.colSpan)) {
      const own = out.slice(cell.col, cell.col + cell.colSpan);
      const open = own.filter(w => !w).length;
      const left = cell.width - own.reduce((a, b) => a + b, 0);
      if (open) own.forEach((w, i) => { if (!w) out[cell.col + i] = Math.max(.5, left / open); });
    }
    return out.map(w => w || 1);
  }

  // The same shares as on paper while that leaves room for the text of every column.
  // Otherwise narrow columns take what they need from those with room to spare.
  function columnWidths(t, natural) {
    const need = natural.map(w => Math.min(w / sizes.table, .8));
    const spans = [];
    for (const cell of t.cells) {
      const { word, line, length } = measure(cell.blocks, sizes.table);
      if (!length && !line) continue;
      const room = length <= 12 ? 5 : length <= 40 ? 6.5 : 9;
      const size = Math.max(Math.min(word * 1.06, 8), Math.min(line * 1.06, room)) + .9;
      if (cell.colSpan === 1) need[cell.col] = Math.max(need[cell.col], size);
      else spans.push([cell, size]);
    }
    for (const [cell, size] of spans.sort((a, b) => a[0].colSpan - b[0].colSpan)) {
      const sum = need.slice(cell.col, cell.col + cell.colSpan).reduce((a, b) => a + b, 0);
      if (size > sum) for (let c = cell.col; c < cell.col + cell.colSpan; c++) need[c] += (size - sum) / cell.colSpan;
    }
    const paper = natural.reduce((a, b) => a + b, 0);
    const least = need.reduce((a, b) => a + b, 0);
    const same = Math.max(...need.map((w, c) => w * paper / natural[c])); // with all shares kept
    const total = Math.max(least, Math.min(same, PHONE * .9));
    const out = natural.map(w => w / paper * total);
    const short = out.reduce((sum, w, c) => sum + Math.max(0, need[c] - w), 0);
    const spare = out.reduce((sum, w, c) => sum + Math.max(0, w - need[c]), 0);
    return out.map((w, c) => (w < need[c] ? need[c] : spare ? w - (w - need[c]) * Math.min(1, short / spare) : w));
  }

  // ---------- memos ----------
  // A mark in the text and the memo under the sheet, each leading to the other.
  function memo(i) {
    const number = ++memos.all;
    const mark = make("button", "jhwp-memo-mark", `메모${number}`);
    const back = make("button", "jhwp-memo-number", `메모${number}`);
    for (const [from, to] of [[mark, back], [back, mark]]) {
      from.type = "button";
      from.addEventListener("click", () => { to.scrollIntoView({ block: "center" }); to.focus({ preventScroll: true }); });
    }
    mark.setAttribute("aria-label", `메모 ${number} 보기`);
    back.setAttribute("aria-label", `메모 ${number}의 본문 위치로`);
    const said = make("div", "jhwp-memo-text");
    blocks(i.blocks, said, { ...body, table: true });
    const by = [i.author, i.date?.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1. $2. $3.")].filter(Boolean).join(" · ");
    if (by) said.append(make("p", "jhwp-memo-by", by));
    memos.here.push(make("div", "jhwp-memo", back, said));
    return mark;
  }

  function captioned(el, { caption, captionFirst }, look) {
    if (!caption?.length || allBlank(caption)) return el;
    const figure = make("figure", "jhwp-figure");
    const note = make("figcaption");
    blocks(caption, note, look);
    figure.append(...[el, note].filter(Boolean));
    if (captionFirst) figure.prepend(note);
    return figure;
  }

  // ---------- pictures ----------
  // As large next to the letters as on paper, and on its side of the page.
  function picture(i, look) {
    const el = make("span", "jhwp-picture");
    const img = make("img");
    img.alt = i.alt ?? "그림";
    const { width, height, crop } = i;
    if (width > 0 && height > 0) {
      el.classList.add("jhwp-sized");
      el.style.width = em(width / look.base);
      el.style.aspectRatio = `${width} / ${height}`;
    }
    if (crop) {
      Object.assign(img.style, {
        width: `${100 / crop.width}%`, height: `${100 / crop.height}%`,
        left: `${-100 * crop.left / crop.width}%`, top: `${-100 * crop.top / crop.height}%`,
      });
    }
    if (i.place) el.classList.add(`jhwp-at-${i.place}`);
    if (i.rotate) img.style.transform = `rotate(${i.rotate}deg)`;
    pictures.add(img, i.ref, () => { el.classList.remove("jhwp-sized"); el.removeAttribute("style"); el.replaceChildren(mark("picture")); });
    if (i.href) {
      const link = make("a", "", img);
      Object.assign(link, { href: i.href, target: "_blank", rel: "noopener noreferrer" });
      el.append(link);
    } else el.append(img);
    return el;
  }

  // One sheet for every page of the original, as long as its text needs. A table that
  // runs over pages is not cut: its sheet stands for all of them.
  const { numbers, count } = doc.pages;
  const pages = [];
  const sheets = [];
  const widths = new Map(doc.sections.flatMap(section => section.blocks.map(p => [p, section.width])));
  for (const p of widths.keys()) {
    let sheet = sheets.at(-1);
    if (!sheet || p.page > sheet.to) {
      for (let blank = sheet ? sheet.to + 1 : 0; blank < p.page; blank++) sheets.push({ from: blank, to: blank, list: [] });
      sheets.push(sheet = { from: p.page, to: p.page, list: [] });
    }
    sheet.list.push(p);
    sheet.to = Math.max(sheet.to, p.endPage ?? 0);
  }
  const last = sheets.at(-1);
  if (last) last.to = Math.max(last.to, count - 1);
  for (const { from, to, list } of sheets) {
    const el = make("section", "jhwp-page");
    memos.here = [];
    const width = widths.get(list[0]);
    blocks(list, el, { ...body, width, scale: width && 100 / width });
    if (memos.here.length) el.append(make("aside", "jhwp-memos", ...memos.here));
    if (numbers) {
      const label = `${numbers[from]}${to > from ? `–${numbers[to]}` : ""}쪽`;
      el.setAttribute("aria-label", label);
      el.append(make("p", "jhwp-page-number", label));
    }
    for (let i = from; i <= to; i++) pages.push(el);
    element.append(el);
  }
  return { element, missing, pages, numbers, serif: sizes.serif > 0, destroy() { pictures.stop(); edges.disconnect(); } };
}

// Floated into the indent, so a line never breaks between a bullet and its text.
function hanging(el, width) {
  el.classList.add("jhwp-hanging");
  Object.assign(el.style, { minWidth: em(width), marginLeft: em(-width) });
}
const onlyMarker = el => el.childNodes.length === 1 && /jhwp-marker\b/.test(el.firstChild.className);

function appendParts(text, parent) {
  for (const part of parts(text)) parent.append(part.shape ? make("span", `jhwp-frame jhwp-${part.shape}`, part.text) : part);
}

// Characters typed over each other: a framed number, or one drawn on top of the next.
function typedOver({ text, shape }) {
  const number = framedNumber(text);
  if (number) return make("span", `jhwp-frame jhwp-${number.shape}`, number.text);
  if (shape !== "overlap") {
    const el = make("span", `jhwp-frame jhwp-${shape}`);
    el.append(...parts(text).map(part => part.text ?? part));
    return el;
  }
  const el = make("span", [...text].length > 1 ? "jhwp-overlap" : "");
  for (const c of text) {
    const one = make("span");
    appendParts(c, one);
    el.append(one);
  }
  return el;
}

function control({ kind, text, checked }) {
  if (kind === "check") return make("span", "jhwp-control", `${checked ? "☑\ufe0e" : "☐"} ${text}`);
  if (kind === "radio") return make("span", "jhwp-control", `${checked ? "◉" : "○"} ${text}`);
  return make("span", "jhwp-control jhwp-field", text || "\u00a0");
}

// "제목 …… 12": the dots fill the line and the page number stands at its end.
function rightColumn(line) {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode()) && !node.data.includes(TO_RIGHT));
  if (!node) return;
  const range = document.createRange();
  range.setStart(node, node.data.indexOf(TO_RIGHT));
  range.setEndAfter(line.lastChild);
  const end = make("span", "jhwp-end");
  end.append(range.extractContents());
  const title = make("span", "", ...line.childNodes);
  for (const part of [title, end]) {
    const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) texts.currentNode.data = texts.currentNode.data.replaceAll(TO_RIGHT, part === end ? "" : " ");
  }
  line.append(title, make("span", "jhwp-dots"), end);
  line.classList.add("jhwp-contents");
}

// ---------- reading pictures as they come near the screen ----------
const TYPES = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47]], ["image/jpeg", [0xff, 0xd8, 0xff]], ["image/gif", [0x47, 0x49, 0x46]], ["image/bmp", [0x42, 0x4d]],
  ["image/tiff", [0x49, 0x49, 0x2a, 0]], ["image/tiff", [0x4d, 0x4d, 0, 0x2a]], ["image/webp", [0x52, 0x49, 0x46, 0x46]],
];
function typeOf(bytes) {
  const found = TYPES.find(([, magic]) => magic.every((value, i) => bytes[i] === value));
  if (found) return found[0];
  // A browser runs no scripts and loads nothing from an SVG shown as a picture.
  return /<svg[\s>]/.test(new TextDecoder().decode(bytes.subarray(0, 1024))) ? "image/svg+xml" : null;
}

function createPictures(images, scroller) {
  const waiting = new Map();
  const load = async img => {
    const { ref, fail } = waiting.get(img);
    waiting.delete(img);
    observer.unobserve(img);
    try {
      const bytes = await images.get(ref)();
      const type = typeOf(bytes);
      if (!type) return fail();
      img.onerror = fail;
      const reader = new FileReader(); // data: and not blob:, which the page's rules forbid
      reader.onload = () => { img.src = reader.result; };
      reader.onerror = fail;
      reader.readAsDataURL(new Blob([bytes], { type }));
    } catch { fail(); }
  };
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) if (isIntersecting && waiting.has(target)) load(target);
  }, { root: scroller, rootMargin: "1500px" });
  return {
    add(img, ref, fail) {
      if (!images.has(ref)) return queueMicrotask(fail);
      waiting.set(img, { ref, fail });
      observer.observe(img);
    },
    stop() { observer.disconnect(); waiting.clear(); },
  };
}
