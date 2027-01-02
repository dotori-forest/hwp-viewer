// HWPX (a ZIP of XML) -> the document model.
import { createCounter, LEVELS } from "./numbering.js";
import { JhwpError, LIMITS, TO_RIGHT } from "./model.js";
import { findPages } from "./pages.js";
import { openZip } from "./zip.js";

const child = (el, name) => {
  for (let c = el?.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name) return c;
  return null;
};
const children = (el, name) => {
  const out = [];
  for (let c = el?.firstElementChild; c; c = c.nextElementSibling) if (!name || c.localName === name) out.push(c);
  return out;
};
const number = (el, name, otherwise = 0) => {
  const value = Number.parseFloat(el?.getAttribute(name));
  return Number.isFinite(value) ? value : otherwise;
};
const points = (el, name) => {
  const value = number(el, name);
  return (value > 0x7fffffff ? value - 0x100000000 : value) / 100; // negative numbers saved unsigned
};
// "#rrggbb", or "#aarrggbb" from older versions; "none" and anything else is no colour.
const colour = value => /^#([0-9a-f]{2})?[0-9a-f]{6}$/i.test(value ?? "") ? `#${value.slice(-6).toLowerCase()}` : null;

const inLine = el => number(child(el, "pos"), "treatAsChar") === 1;

function parseXml(bytes) {
  const source = new TextDecoder().decode(bytes);
  const parse = xml => {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    return doc.getElementsByTagName("parsererror").length ? null : doc.documentElement;
  };
  // Characters XML forbids stop the browser's parser, though Hangul reads past them.
  const root = parse(source) ?? parse(source.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, ""));
  if (!root) throw new JhwpError("문서 내용이 손상되어 읽을 수 없습니다.");
  return root;
}

export async function readHwpx(bytes) {
  const zip = openZip(bytes);
  const xml = async name => parseXml(await zip.read(name));
  if (zip.has("META-INF/manifest.xml") && (await xml("META-INF/manifest.xml")).getElementsByTagNameNS("*", "encryption-data").length) {
    throw new JhwpError("암호가 걸린 문서입니다.", { handOff: true });
  }
  const files = await readPackage(zip, xml);
  if (!files.sections.length) throw new JhwpError("한글 문서가 아니거나 내용이 없습니다.", { handOff: true });
  const shapes = zip.has("Contents/header.xml") ? readHeader(await xml("Contents/header.xml")) : readHeader(null);
  const budget = { cells: LIMITS.tableCells, grid: LIMITS.tableGrid };
  const sections = [];
  const measured = []; // what the saved line positions say, for finding pages
  for (const name of files.sections) {
    const root = await xml(name);
    const { section, facts } = readSection(root, shapes, budget);
    sections.push(section);
    measured.push(facts);
    await new Promise(resolve => setTimeout(resolve)); // let the screen breathe between sections
  }
  const backdrops = measured.flatMap(facts => facts.backdrops);
  if (backdrops.length) {
    const masters = zip.names.filter(name => /(^|\/)masterpage\d+\.xml$/i.test(name));
    const repeated = (await Promise.all(masters.map(xml))).map(letters);
    for (const move of backdrops) move(repeated);
  }
  const images = new Map([...files.images].map(([ref, name]) => [ref, () => zip.read(name)]));
  return { format: "hwpx", sections, images, pages: layPages(sections, measured) };
}

// Whether the document has memos, without reading all of it.
export async function hasMemos(bytes) {
  const zip = openZip(bytes);
  if (zip.has("META-INF/manifest.xml") && new TextDecoder().decode(await zip.read("META-INF/manifest.xml")).includes("encryption-data")) {
    throw new JhwpError("암호가 걸린 문서입니다.", { handOff: true });
  }
  for (const name of zip.names.filter(name => /^Contents\/section\d+\.xml$/i.test(name))) {
    if (/type="MEMO"/.test(new TextDecoder().decode(await zip.read(name)))) return true;
  }
  return false;
}

const letters = el => [...el.getElementsByTagNameNS("*", "t")].map(t => t.textContent).join("").replace(/\s/g, "");

// Gives every paragraph of the body its page, cutting those that run on to the next.
// Without trustworthy positions only breaks the writer put in are known, and no numbers.
function layPages(sections, measured) {
  const found = findPages(measured);
  let page = -1;
  sections.forEach((section, s) => {
    section.blocks = section.blocks.flatMap((p, i) => {
      const { order, pieces } = measured[s].places.get(p);
      const fact = found?.starts[s][order];
      if (!fact) {
        if (!i || measured[s].paragraphs[order].starts === "page") page++;
        return Object.assign(p, { page });
      }
      Object.assign(p, { page: fact.page }, fact.end && { endPage: fact.end });
      return cut(p, pieces, fact.cuts);
    });
  });
  return { numbers: found?.numbers ?? null, count: found?.numbers.length ?? page + 1 };
}

// pieces say where in the paragraph each inline, or a part of its text, was saved.
function cut(p, pieces, cuts) {
  const out = [p];
  for (const { char, page } of cuts) {
    const piece = pieces.find(({ at, length }) => char < at + length);
    const from = out.at(-1);
    const index = piece ? from.inlines.indexOf(piece.inline) : -1;
    if (index < 0) continue;
    const inside = piece.inline.type === "text" ? piece.from + Math.max(0, char - piece.at) : 0;
    const rest = from.inlines.splice(index);
    if (inside) {
      const [first] = rest;
      from.inlines.push({ ...first, text: first.text.slice(0, inside) });
      rest[0] = { ...first, text: first.text.slice(inside) };
      for (const other of pieces) if (other.inline === first) Object.assign(other, { inline: rest[0], from: other.from - inside });
    }
    if (!from.inlines.length && !from.marker) { from.inlines = rest; from.page = page; continue; }
    const next = { type: "paragraph", inlines: rest, page, continued: true, ...(p.style && { style: p.style }) };
    if (from.endPage) { next.endPage = from.endPage; delete from.endPage; }
    out.push(next);
  }
  return out;
}

// Which parts are sections, in order, and which pictures the ids stand for.
async function readPackage(zip, xml) {
  const images = new Map();
  const listed = [];
  if (zip.has("Contents/content.hpf")) {
    const root = await xml("Contents/content.hpf");
    const items = new Map(children(child(root, "manifest"), "item").map(item => [item.getAttribute("id"), item.getAttribute("href") ?? ""]));
    for (const [id, href] of items) {
      const name = [href, `Contents/${href}`].find(zip.has);
      if (name && /(^|\/)BinData\//i.test(name)) images.set(id, name);
    }
    for (const ref of children(child(root, "spine"), "itemref")) {
      const name = items.get(ref.getAttribute("idref"));
      if (/section\d+\.xml$/i.test(name ?? "") && zip.has(name)) listed.push(name);
    }
  }
  const order = name => Number(name.match(/(\d+)\.xml$/i)[1]);
  const found = zip.names.filter(name => /^Contents\/section\d+\.xml$/i.test(name)).sort((a, b) => order(a) - order(b));
  return { images, sections: listed.length >= found.length ? [...new Set(listed)] : found };
}

// ---------- shapes of characters, paragraphs, borders and lists ----------
function readHeader(root) {
  const list = child(root, "refList");
  const table = (group, item, read) => new Map(children(child(list, group), item).map(el => [el.getAttribute("id"), read(el)]));
  const counters = new Map();
  const lists = table("numberings", "numbering", el => {
    const levels = [];
    for (const head of children(el, "paraHead")) {
      const level = number(head, "level", 1) - 1;
      if (!(level >= 0 && level < LEVELS)) continue;
      const start = Math.trunc(Math.min(Math.max(number(head, "start", 1), 0), LIMITS.numberStart));
      levels[level] = { start, format: head.getAttribute("numFormat"), text: head.textContent.trim().slice(0, 100) };
    }
    return levels;
  });
  const border = table("borderFills", "borderFill", readBorder);
  const hangul = children(child(list, "fontfaces"), "fontface").find(el => el.getAttribute("lang") === "HANGUL");
  const fonts = new Map(children(hangul, "font").map(el => [el.getAttribute("id"), fontLook(el.getAttribute("face") ?? "")]));
  return {
    text: table("charProperties", "charPr", el => readTextStyle(el, fonts)),
    paragraph: table("paraProperties", "paraPr", el => readParagraphStyle(el, border)),
    border,
    bullet: table("bullets", "bullet", el => (number(el, "useImage") ? "•" : el.getAttribute("char") ?? "")),
    nextNumber(id, level) {
      if (!lists.has(id)) return "";
      if (!counters.has(id)) counters.set(id, createCounter(lists.get(id)));
      return counters.get(id)(level);
    },
  };
}

// What matters of a font is whether it has serifs and is heavy by itself. The kind saved
// in the file calls most serif fonts gothic, so the name decides.
const SERIF = /바탕|명조|batang|myeongjo|myungjo|궁서|gungsuh|혜서|haeseo|순명|부리|serif|times|garamond|georgia|cambria/i;
const SANS = /산세리프|sans|돋움|고딕|dotum|gothic/i;
const HEAVY = /헤드라인|견고딕|견명조|태고딕|태명조|울릉도|bold|black|heavy|\bEB$/i;
const fontLook = face => ({ serif: SERIF.test(face) && !SANS.test(face), heavy: HEAVY.test(face) && !/semi ?light|demi ?light/i.test(face) });

const LINES = /^(SOLID|DASH|DOT|DASH_DOT|DASH_DOT_DOT|LONG_DASH|CIRCLE|DOUBLE_SLIM|SLIM_THICK|THICK_SLIM|SLIM_THICK_SLIM|WAVE|DOUBLEWAVE)$/;

function readTextStyle(el, fonts) {
  const style = {};
  const font = fonts.get(child(el, "fontRef")?.getAttribute("hangul"));
  if (font?.serif) style.serif = true;
  const spacing = number(child(el, "spacing"), "hangul") / 100;
  if (Math.abs(spacing) >= .02) style.spacing = Math.max(-.1, Math.min(.5, spacing));
  const size = points(el, "height") * number(child(el, "relSz"), "hangul", 100) / 100;
  if (size > 0) style.size = size;
  for (const name of ["bold", "italic"]) if (child(el, name)) style[name] = true;
  if (font?.heavy) style.bold = true;
  const line = child(el, "underline")?.getAttribute("type");
  if (line === "BOTTOM") style.underline = true;
  // "3D" is what Hangul writes when there is no line.
  if (line === "CENTER" || LINES.test(child(el, "strikeout")?.getAttribute("shape") ?? "")) style.strike = true;
  const color = colour(el.getAttribute("textColor"));
  if (color && color !== "#000000") style.color = color;
  const background = colour(el.getAttribute("shadeColor"));
  if (background && background !== "#ffffff") style.background = background;
  if (child(el, "supscript")) style.script = "sup";
  if (child(el, "subscript")) style.script = "sub";
  return style;
}

function readParagraphStyle(el, borders) {
  // Newer measurements are in "case"; "default" repeats them doubled for old programs.
  const from = name => {
    for (const branch of children(el, "switch")) {
      const found = child(child(branch, "case"), name) ?? child(child(branch, "default"), name);
      if (found) return found;
    }
    return child(el, name);
  };
  const style = {};
  const align = child(el, "align")?.getAttribute("horizontal") ?? "";
  if (/^(CENTER|DISTRIBUTE)/.test(align)) style.align = "center";
  else if (align === "RIGHT") style.align = "right";
  // Lines that may break inside words fill the width without wide gaps.
  else if (align === "JUSTIFY" && child(el, "breakSetting")?.getAttribute("breakNonLatinWord") === "BREAK_WORD") style.align = "justify";
  const margin = from("margin");
  const left = points(child(margin, "left"), "value");
  const indent = points(child(margin, "intent"), "value");
  if (left > 0) style.left = left;
  if (indent) style.indent = indent;
  const [before, after] = ["prev", "next"].map(name => points(child(margin, name), "value"));
  if (before > 0) style.before = before;
  if (after > 0) style.after = after;
  const spacing = from("lineSpacing");
  if (spacing?.getAttribute("type") === "PERCENT") style.line = number(spacing, "value", 160) / 100;
  else if (/^(FIXED|AT_LEAST)$/.test(spacing?.getAttribute("type"))) style.lineHeight = points(spacing, "value");
  const frame = child(el, "border");
  const around = borders.get(frame?.getAttribute("borderFillIDRef"));
  if (around?.borders || around?.fill) style.frame = { ...around, connect: number(frame, "connect") === 1 };
  const head = from("heading");
  const kind = head?.getAttribute("type");
  if (kind && kind !== "NONE") {
    const level = number(head, "level");
    if (kind === "OUTLINE") style.outline = level;
    return { style, list: { kind, id: head.getAttribute("idRef"), level } };
  }
  return { style };
}

function readBorder(el) {
  const side = name => {
    const line = child(el, `${name}Border`);
    if (!line || (line.getAttribute("type") ?? "NONE") === "NONE") return null;
    const kind = line.getAttribute("type");
    const shape = /^(DASH|LONG_DASH)/.test(kind) ? "dashed" : /^(DOT|CIRCLE)/.test(kind) ? "dotted" : /DOUBLE|SLIM/.test(kind) ? "double" : null;
    return { width: number(line, "width", .1) * 72 / 25.4, ...(shape && { shape }), color: colour(line.getAttribute("color")) ?? "#000000" };
  };
  const borders = { top: side("top"), right: side("right"), bottom: side("bottom"), left: side("left") };
  const gradient = readGradient(el);
  return { fill: readFill(el), ...(gradient && { gradient }), borders: Object.values(borders).some(Boolean) ? borders : null };
}

function readGradient(el) {
  const found = child(child(el, "fillBrush"), "gradation");
  if (found?.getAttribute("type") !== "LINEAR") return null;
  const colors = children(found, "color").map(c => colour(c.getAttribute("value")));
  return colors.length > 1 && colors.every(Boolean) ? { angle: number(found, "angle"), colors: colors.slice(0, 8) } : null;
}

function readFill(el) {
  const brush = child(el, "fillBrush");
  const plain = child(brush, "winBrush");
  if (plain) return number(plain, "alpha") >= 255 ? null : colour(plain.getAttribute("faceColor"));
  const steps = children(child(brush, "gradation"), "color").map(c => colour(c.getAttribute("value"))).filter(Boolean);
  if (!steps.length) return null;
  const mix = [1, 3, 5].map(at => Math.round(steps.reduce((sum, c) => sum + parseInt(c.slice(at, at + 2), 16), 0) / steps.length));
  return `#${mix.map(c => c.toString(16).padStart(2, "0")).join("")}`;
}

// ---------- the body ----------
const SPACES = { lineBreak: "\n", nbSpace: "\u00a0", fwSpace: " ", hypen: "\u00ad", hyphen: "\u00ad" };
const DRAWINGS = new Set(["rect", "ellipse", "arc", "polygon", "curve", "line", "connectLine", "container", "unknownObject", "textart"]);
const CONTROLS = { checkBtn: "check", radioBtn: "radio", btn: "button", comboBox: "select", edit: "edit" };
const FRAMES = { CIRCLE: "circle", REVERSAL_CIRCLE: "circle-fill", RECTANGLE: "box", REVERSAL_RECTANGLE: "box-fill" };

function readSection(root, shapes, budget) {
  const section = { width: pageOf(root).width / 100, blocks: [], headers: [], footers: [] };
  const outlineList = root.getElementsByTagNameNS("*", "secPr")[0]?.getAttribute("outlineShapeIDRef");
  let deleted = false; // inside text removed with change tracking on
  let marked = null; // highlighter colour
  let depth = 0;
  const links = []; // fields that are open, innermost last
  // Page finding looks at paragraphs of the body only, not at what is inside them.
  const facts = { ...pageOf(root), paragraphs: [], places: new Map(), backdrops: [] };
  let spot = null; // { at, pieces } while one of those is read, counted as Hangul counts
  const pass = (length, inline, from = 0) => {
    if (!spot) return;
    if (inline) spot.pieces.push({ at: spot.at, length, inline, from });
    spot.at += length;
  };

  const list = holder => {
    if (!holder) return [];
    if (++depth > LIMITS.depth) throw new JhwpError("표나 글상자가 너무 깊게 겹쳐 있어 읽을 수 없습니다.");
    const out = [];
    for (const p of children(holder, "p")) {
      const top = depth === 0;
      if (top) spot = { at: 0, pieces: [] };
      const { pieces } = spot ?? {};
      const read = paragraph(p);
      if (top) { spot = null; facts.paragraphs.push(factsOf(p, facts)); } // after the limits were checked
      if (read && top) facts.places.set(read, { order: facts.paragraphs.length - 1, pieces });
      if (read) out.push(read);
    }
    depth--;
    return out;
  };
  const caption = el => {
    const found = child(el, "caption");
    if (!found) return {};
    return { caption: list(child(found, "subList")), ...(/^(TOP|LEFT)$/.test(found.getAttribute("side")) && { captionFirst: true }) };
  };

  function paragraph(p) {
    const shape = shapes.paragraph.get(p.getAttribute("paraPrIDRef"));
    const out = { type: "paragraph", inlines: [] };
    if (shape && Object.keys(shape.style).length) out.style = shape.style;
    const startedDeleted = deleted;
    // Numbers are given in reading order: before what is inside the paragraph.
    const head = shape?.list;
    const inlines = () => {
      for (const run of children(p, "run")) {
        const style = shapes.text.get(run.getAttribute("charPrIDRef"));
        for (const el of children(run)) inline(el, style, out.inlines);
      }
    };
    if (head && !(startedDeleted && !p.getElementsByTagNameNS("*", "deleteEnd").length)) {
      const marker = head.kind === "BULLET" ? shapes.bullet.get(head.id) ?? "●" // not defined: Hangul's own
        : shapes.nextNumber(head.kind === "OUTLINE" ? outlineList : head.id, head.level);
      if (marker?.trim()) out.marker = marker.trim().replaceAll("\u00ad", "-"); // on its own it would be invisible
    }
    const open = links.length;
    inlines();
    closeFields(open, out.inlines); // a field left open must not link the rest
    if (!out.inlines.length) { // the height of an empty line
      const size = shapes.text.get(child(p, "run")?.getAttribute("charPrIDRef"))?.size;
      if (size) out.size = size;
    }
    return startedDeleted && deleted && !out.inlines.length ? null : out;
  }

  function addText(value, style, out, more, length = value?.length) {
    if (!value) return;
    const href = links.findLast(link => link.href)?.href;
    const look = marked ? { ...style, background: marked } : style;
    const last = out.at(-1);
    if (!more && last?.type === "text" && !last.shape && last.style === look && last.href === href) { pass(length, last, last.text.length); last.text += value; }
    else { out.push({ type: "text", text: value, ...(look && { style: look }), ...(href && { href }), ...more }); pass(length, out.at(-1)); }
  }

  function textOf(node, style, out) {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) { if (deleted) pass(c.data.length); else addText(c.data, style, out); continue; }
      if (c.nodeType !== 1) continue;
      const name = c.localName;
      if (name === "deleteBegin" || name === "deleteEnd") deleted = name === "deleteBegin";
      else if (name === "markpenBegin") marked = highlight(c);
      else if (name === "markpenEnd") marked = null;
      else if (!deleted && name === "tab") addText(/^(1|2|RIGHT)$/.test(c.getAttribute("type")) && !/^(0|NONE)$/.test(c.getAttribute("leader") ?? "0") ? TO_RIGHT : "\t", style, out, null, WIDE);
      else if (deleted && (name === "tab" || SPACES[name])) pass(name === "tab" ? WIDE : 1);
      else if (!deleted && SPACES[name]) addText(SPACES[name], style, out);
      if (c.firstChild) textOf(c, style, out);
    }
  }
  const highlight = el => { const c = colour(el.getAttribute("color")); return c === "#ffffff" ? null : c; };

  // What is not text takes the room of eight characters, and its own text none.
  function inline(el, style, out) {
    const name = el.localName;
    if (!spot || name === "t" || /^(delete|markpen)/.test(name)) return object(el, name, style, out);
    const outer = spot;
    const before = out.length;
    spot = null;
    object(el, name, style, out);
    spot = outer;
    if (isBackdrop(el, facts)) {
      // Drawn behind a whole page. When it says what the master pages repeat on every
      // page, it is no part of the text, where it would stand between two sentences.
      const [own, said] = [out.slice(before), letters(el)];
      facts.backdrops.push(repeated => {
        if (!said || !repeated.includes(said)) return;
        for (const i of own) out.splice(out.indexOf(i), 1);
        section.headers.push([{ type: "paragraph", inlines: own }]);
      });
    }
    for (let i = before; i < out.length; i++) pass(0, out[i]);
    pass(name === "ctrl" ? WIDE * children(el).length : WIDE, out[before]);
  }

  function object(el, name, style, out) {
    if (name === "t") return textOf(el, style, out);
    if (name === "deleteBegin" || name === "deleteEnd") { deleted = name === "deleteBegin"; return; }
    if (name === "markpenBegin") { marked = highlight(el); return; }
    if (name === "markpenEnd") { marked = null; return; }
    if (deleted) return;
    if (name === "ctrl") for (const c of children(el)) control(c, out);
    else if (name === "tbl") out.push({ ...table(el), ...caption(el) });
    else if (name === "pic") out.push({ ...picture(el), ...caption(el) });
    else if (name === "equation" || name === "chart" || name === "ole" || name === "video") out.push({ type: "placeholder", what: name, ...caption(el) });
    else if (DRAWINGS.has(name)) drawing(el, style, out);
    else if (name === "switch") { // the same object saved twice, for newer and older programs
      for (const c of children(child(el, "case") ?? child(el, "default"))) inline(c, style, out);
    } else if (name === "compose") {
      const shape = FRAMES[(el.getAttribute("circleType") ?? "").replace("SHAPE_", "")] ?? "overlap";
      addText(el.getAttribute("composeText"), style, out, { shape });
    } else if (name === "dutmal") {
      addText(child(el, "mainText")?.textContent, style, out);
      addText(child(el, "subText")?.textContent, { ...style, ruby: true }, out);
    } else if (CONTROLS[name]) {
      const text = el.getAttribute("caption") || child(el, "text")?.textContent || el.getAttribute("selectedValue") || "";
      out.push({ type: "control", kind: CONTROLS[name], text, ...(el.getAttribute("value") === "CHECKED" && { checked: true }) });
    }
  }

  // A memo stands after the words it is about.
  function closeFields(from, out) {
    for (const { memo } of links.splice(from)) if (memo) out.push(memo);
  }
  function memo(el) {
    const said = name => children(child(el, "parameters")).find(c => c.getAttribute("name") === name)?.textContent.trim();
    const [author, date] = [said("Author"), said("CreateDateTime")?.match(/^\d{4}-\d\d-\d\d/)?.[0]];
    return { type: "note", kind: "memo", ...(author && { author }), ...(date && { date }), blocks: list(child(el, "subList")) };
  }

  function control(el, out) {
    const name = el.localName;
    if (name === "header" || name === "footer") section[`${name}s`].push(list(child(el, "subList")));
    else if (name === "footNote" || name === "endNote") {
      out.push({ type: "note", kind: name.toLowerCase(), number: number(el, "number") || undefined, blocks: list(child(el, "subList")) });
    } else if (name === "fieldBegin") {
      links.push({ id: el.getAttribute("id"), href: el.getAttribute("type") === "HYPERLINK" ? fieldAddress(el) : null, memo: child(el, "subList") ? memo(el) : null });
    } else if (name === "fieldEnd") {
      const at = links.findLastIndex(link => link.id === el.getAttribute("beginIDRef"));
      if (at >= 0) closeFields(at, out);
    } else if (name === "autoNum" && !/NOTE$/.test(el.getAttribute("numType") ?? "")) {
      const format = child(el, "autoNumFormat");
      out.push({ type: "number", text: `${format?.getAttribute("prefixChar") ?? ""}${number(el, "num", 1)}${format?.getAttribute("suffixChar") ?? ""}` });
    }
  }

  function table(el) {
    const cells = [];
    let rows = 0, columns = 0;
    const tooLarge = () => new JhwpError("표가 너무 커서 이 화면에서는 읽을 수 없습니다.");
    const count = (holder, name, least) => Math.max(least, Math.trunc(number(holder, name, least)));
    const zones = children(child(el, "cellzoneList"), "cellzone");
    for (const tc of children(el, "tr").flatMap(tr => children(tr, "tc"))) {
      if (--budget.cells < 0) throw tooLarge();
      const [at, span, size] = ["cellAddr", "cellSpan", "cellSz"].map(name => child(tc, name));
      const inner = child(tc, "subList");
      const [row, col] = [count(at, "rowAddr", 0), count(at, "colAddr", 0)];
      const [rowSpan, colSpan] = [count(span, "rowSpan", 1), count(span, "colSpan", 1)];
      rows = Math.max(rows, row + 1); // a span that goes on below the last row is only cut
      columns = Math.max(columns, col + colSpan);
      if (rows > LIMITS.tableRows || columns > LIMITS.tableColumns) throw tooLarge();
      const { fill, gradient, borders } = shapes.border.get(tc.getAttribute("borderFillIDRef")) ?? {};
      const zone = fill ? null : zones.findLast(z => row >= number(z, "startRowAddr") && row <= number(z, "endRowAddr") && col >= number(z, "startColAddr") && col <= number(z, "endColAddr"));
      const colour = fill ?? shapes.border.get(zone?.getAttribute("borderFillIDRef"))?.fill;
      const vertical = { CENTER: "middle", BOTTOM: "bottom" }[inner?.getAttribute("vertAlign")];
      cells.push({
        row, col, rowSpan, colSpan,
        width: points(size, "width"), height: points(size, "height"), ...roomOf(tc, el),
        ...(number(tc, "header") && { header: true }), ...(colour && { fill: colour }), ...(gradient && { gradient }), ...(borders && { borders }), ...(vertical && { vertical }),
        blocks: list(inner),
      });
    }
    budget.grid -= rows * columns;
    if (budget.grid < 0) throw tooLarge();
    return { type: "table", rows: number(el, "rowCnt"), cols: number(el, "colCnt"), cells, height: points(child(el, "sz"), "height"), inLine: inLine(el), ...placeOf(el) };
  }

  // Above and below the text of a cell.
  function roomOf(tc, el) {
    const margin = marginOf(tc, el);
    return margin ? { above: points(margin, "top"), below: points(margin, "bottom") } : {};
  }

  // Where an object that text flows past stands.
  function placeOf(el) {
    const at = { CENTER: "center", RIGHT: "right" }[child(el, "pos")?.getAttribute("horzAlign")];
    return at && !inLine(el) ? { place: at } : {};
  }

  // The side nearest to a picture placed by its distance from the left, as most are.
  function sideOf(el, width) {
    const pos = child(el, "pos");
    const across = facts.width / 100;
    const from = points(pos, "horzOffset") - (pos?.getAttribute("horzRelTo") === "PAPER" ? facts.left / 100 : 0);
    if (depth > 0 || !(across > width)) return null;
    const share = from / (across - width); // 0 at the left, 1 at the right
    return share > .75 ? "right" : share > .25 ? "center" : null;
  }

  function picture(el) {
    const size = ["sz", "curSz", "orgSz"].map(name => child(el, name)).find(s => number(s, "width") > 0 && number(s, "height") > 0);
    const [clip, full] = [child(el, "imgClip"), child(el, "imgDim")];
    const out = {
      type: "image", ref: child(el, "img")?.getAttribute("binaryItemIDRef") ?? "", width: points(size, "width"), height: points(size, "height"),
      inLine: inLine(el), ...placeOf(el),
    };
    const at = out.inLine || out.place ? null : sideOf(el, out.width);
    if (at) out.place = at;
    const [w, h] = [number(full, "dimwidth"), number(full, "dimheight")];
    const [left, right, top, bottom] = ["left", "right", "top", "bottom"].map(name => number(clip, name));
    if (w > 0 && h > 0 && right > left && bottom > top && (left > w * .01 || top > h * .01 || right < w * .99 || bottom < h * .99)) {
      out.crop = { left: left / w, top: top / h, width: (right - left) / w, height: (bottom - top) / h };
    }
    const turn = ((Math.round(number(child(el, "rotationInfo"), "angle") / 90) * 90) % 360 + 360) % 360;
    if (turn) out.rotate = turn;
    const comment = child(el, "shapeComment")?.textContent.trim();
    if (comment && !/^(그림입니다|묶음 개체입니다)/.test(comment)) out.alt = comment;
    const href = safeAddress(el.getAttribute("href"));
    if (href) out.href = href;
    return out;
  }

  function drawing(el, style, out) {
    const name = el.localName;
    const box = child(el, "drawText");
    if (box) {
      const shape = child(el, "lineShape");
      const line = (shape?.getAttribute("style") ?? "NONE") !== "NONE" && { width: points(shape, "width"), color: colour(shape.getAttribute("color")) ?? "#000000" };
      const size = points(child(el, "sz"), "width") || points(child(el, "curSz"), "width");
      const fill = readFill(el);
      out.push({ type: "textbox", blocks: list(child(box, "subList")), ...(fill && { fill }), ...(line && { borders: { top: line, right: line, bottom: line, left: line } }), ...(size > 0 && { width: size }), ...placeOf(el), inLine: inLine(el), ...caption(el) });
    } else if (name !== "container") {
      out.push({ type: "placeholder", what: "drawing", ...(/^(rect|line|connectLine)$/.test(name) && { plain: true }), ...caption(el) });
    }
    if (name === "container") {
      if (++depth > LIMITS.depth) throw new JhwpError("그림이 너무 깊게 묶여 있어 읽을 수 없습니다.");
      for (const c of children(el)) if (c.localName !== "caption") inline(c, style, out);
      depth--;
      const found = child(el, "caption");
      if (found) out.push({ type: "textbox", blocks: list(child(found, "subList")) });
    }
  }

  depth = -1; // the section itself is not inside anything
  section.blocks = list(root);
  return { section, facts };
}

// ---------- saved positions, for pages.js ----------
const WIDE = 8;
const long = (el, name) => points(el, name) * 100; // as saved, with its sign

// The height of the text area and the number the first page is given.
function pageOf(root) {
  const page = root.getElementsByTagNameNS("*", "pagePr")[0];
  const margin = child(page, "margin");
  const across = page?.getAttribute("landscape") === "NARROWLY";
  const height = number(page, across ? "width" : "height") - ["top", "bottom", "header", "footer"].reduce((sum, name) => sum + number(margin, name), 0);
  const width = number(page, across ? "height" : "width") - ["left", "right", "gutter"].reduce((sum, name) => sum + number(margin, name), 0);
  return { width, left: number(margin, "left") + number(margin, "gutter"), paper: [number(page, "width"), number(page, "height")], height: height > 0 ? height : 1e9, number: number(root.getElementsByTagNameNS("*", "startNum")[0], "page") };
}

function isBackdrop(el, { paper: [width, height] }) {
  const size = child(el, "sz");
  return el.getAttribute("textWrap") === "BEHIND_TEXT" && number(size, "width") > width * .8 && number(size, "height") > height * .8;
}

const linesOf = p => children(p, "linesegarray").flatMap(array => children(array, "lineseg")).map(line =>
  ({ at: long(line, "vertpos"), size: long(line, "vertsize"), char: number(line, "textpos") }));

function factsOf(p, page) {
  const runs = children(p, "run").flatMap(run => children(run));
  const controls = runs.filter(el => el.localName === "ctrl").flatMap(el => children(el));
  const numbered = controls.findLast(el => el.localName === "newNum" && el.getAttribute("numType") === "PAGE");
  const is = name => p.getAttribute(name) === "1";
  return {
    starts: is("pageBreak") ? "page" : is("columnBreak") ? "column" : undefined,
    columns: number(controls.find(el => el.localName === "colPr"), "colCount"), number: number(numbered, "num"),
    lines: linesOf(p),
    tables: runs.filter(el => el.localName === "tbl").map(el => tableFacts(el, page)).filter(Boolean),
  };
}

// A cell has the margins of its table unless it says that its own count.
const marginOf = (tc, table) => (number(tc, "hasMargin") ? null : child(table, "inMargin")) ?? child(tc, "cellMargin");

function tableFacts(el, page) {
  const pos = child(el, "pos");
  const inline = inLine(el);
  const wrap = el.getAttribute("textWrap");
  // Text that would flow beside a table this wide goes below it.
  const below = wrap === "TOP_AND_BOTTOM" || (wrap === "SQUARE" && number(child(el, "sz"), "width") > page.width * .8);
  if (!inline && !(below && pos?.getAttribute("vertRelTo") === "PARA")) return null;
  const rows = [];
  for (const tc of children(el, "tr").flatMap(tr => children(tr, "tc"))) {
    const at = number(child(tc, "cellAddr"), "rowAddr");
    if (!(at >= 0 && at < LIMITS.tableRows)) continue;
    const row = rows[at] ??= { height: 0 };
    if (number(child(tc, "cellSpan"), "rowSpan", 1) > 1) continue;
    const margin = marginOf(tc, el);
    const edge = Math.max(0, long(margin, "top")) + Math.max(0, long(margin, "bottom"));
    const pieces = [edge];
    let last = -1;
    for (const line of children(child(tc, "subList"), "p").flatMap(linesOf)) {
      if (!(line.size > 0) || line.at > 1e7) continue;
      if (line.at < last) pieces.push(edge); // the cell goes on at the top of the next page
      last = line.at;
      pieces.push(Math.max(pieces.pop(), line.at + line.size + edge));
    }
    if (pieces.length === 1) row.height = Math.max(row.height, long(child(tc, "cellSz"), "height"), pieces[0]);
    else if (pieces.length === row.pieces?.length) row.pieces = pieces.map((piece, i) => Math.max(piece, row.pieces[i]));
    else if (pieces.length > (row.pieces?.length ?? 0)) row.pieces = pieces;
  }
  return {
    height: long(child(el, "sz"), "height"), rows: Array.from(rows, row => row ?? { height: 0 }),
    split: { CELL: "cell", TABLE: "row" }[el.getAttribute("pageBreak")] ?? "none", inLine: inline, offset: inline ? 0 : long(pos, "vertOffset"),
  };
}

// ---------- links ----------
// A document may only lead to these; "javascript:" and the like are dropped.
export function safeAddress(value) {
  const address = (value ?? "").replace(/\\(.)/g, "$1").split(/;\d+;\d+;/)[0].trim();
  try {
    const url = new URL(/^www\./i.test(address) ? `http://${address}` : address);
    return ["http:", "https:", "mailto:", "tel:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function fieldAddress(el) {
  const values = new Map(children(child(el, "parameters")).map(p => [p.getAttribute("name"), p.textContent]));
  return safeAddress(values.get("Path")) ?? safeAddress(values.get("Command"));
}
