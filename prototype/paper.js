// PROTOTYPE, not part of the site: a page of HWPX as Hangul laid it out.
// Lines stand where the file says Hangul put them (hp:lineseg); nothing is broken into
// lines here unless the file has none, or { own: true } asks for it to see how well that
// would go. It was made to compare ways of showing a document: see docs/jhwp-paper.md.
// Lengths are HWPUNIT (1/100 pt) until they are drawn, 75 to a CSS pixel.
import { createCounter } from "../src/jhwp/numbering.js";
import { openZip } from "../src/jhwp/zip.js";

const kids = (el, name) => [...(el?.children ?? [])].filter(c => !name || c.localName === name);
const kid = (el, name) => kids(el, name)[0];
const num = (el, name, otherwise = 0) => {
  const v = Number.parseFloat(el?.getAttribute(name));
  return Number.isFinite(v) ? (v > 0x7fffffff ? v - 0x100000000 : v) : otherwise;
};
const colour = v => (/^#([0-9a-f]{2})?[0-9a-f]{6}$/i.test(v ?? "") ? `#${v.slice(-6)}` : null);
const sum = list => list.reduce((a, b) => a + b, 0);
const px = u => `${Math.round(u / 75 * 1000) / 1000}px`;
const box = (className, x, y, w, h) => {
  const el = document.createElement("div");
  el.className = className;
  Object.assign(el.style, { left: px(x), top: px(y) }, w !== undefined && { width: px(w) }, h !== undefined && { height: px(h) });
  return el;
};
const KINDS = ["HANGUL", "LATIN"];
const SERIF = /바탕|명조|batang|myeongjo|궁서|혜서|serif|times/i;
const HEAVY = /헤드라인|견고딕|견명조|태고딕|태명조|울릉도|bold|heavy/i;
// How wide a Hangul letter of a font is; nearly all are as wide as they are high.
const WIDTHS = [[/함초롬|HCR/i, .976], [/한컴 ?고딕/, .875], [/KoPub/i, .826]];

const pen = document.createElement("canvas").getContext("2d");
const latin = new Map();
function latinWidth(ch, serif) {
  const key = ch + serif;
  if (!latin.has(key)) { pen.font = `100px ${serif ? "Times New Roman" : "Arial"}`; latin.set(key, pen.measureText(ch).width / 100); }
  return latin.get(key);
}
const WIDE = /[\u1100-\u11ff\u2013-\u303f\u3040-\uffef]/;
function advance(ch, c) {
  const own = ch === " " ? .5 : WIDE.test(ch) ? (/[가-힣]/.test(ch) ? c.em : 1) : latinWidth(ch, c.serif);
  return c.size * (own * c.ratio + c.spacing);
}

// ---------- shapes ----------
function readShapes(root) {
  const list = kid(root, "refList");
  const table = (group, item, read) => new Map(kids(kid(list, group), item).map(el => [el.getAttribute("id"), read(el)]));
  const faces = new Map(kids(kid(list, "fontfaces"), "fontface").map(f => [f.getAttribute("lang"), new Map(kids(f, "font").map(x => [x.getAttribute("id"), x.getAttribute("face") ?? ""]))]));
  const line = (el, name) => {
    const s = kid(el, name);
    const type = s?.getAttribute("type") ?? "NONE";
    return type === "NONE" ? null : { width: Math.max(.1, num(s, "width", .1)) * 7200 / 25.4, color: colour(s.getAttribute("color")) ?? "#000", dash: /DASH/.test(type) ? "4 2" : /DOT/.test(type) ? "1 1.5" : null, double: /DOUBLE|SLIM/.test(type) };
  };
  const lists = table("numberings", "numbering", el => {
    const levels = [];
    for (const h of kids(el, "paraHead")) levels[num(h, "level", 1) - 1] = { start: num(h, "start", 1), format: h.getAttribute("numFormat"), text: h.textContent.trim() };
    return levels;
  });
  const counters = new Map();
  const from = (el, name) => {
    for (const s of kids(el, "switch")) for (const b of ["case", "default"]) { const f = kid(kid(s, b), name); if (f) return f; }
    return kid(el, name);
  };
  return {
    char: table("charProperties", "charPr", el => {
      const face = faces.get("HANGUL")?.get(kid(el, "fontRef")?.getAttribute("hangul")) ?? "";
      const underline = kid(el, "underline")?.getAttribute("type");
      const [sup, sub] = ["supscript", "subscript"].map(n => !!kid(el, n));
      return {
        size: num(el, "height", 1000) * num(kid(el, "relSz"), "hangul", 100) / 100 * (sup || sub ? .6 : 1), ratio: num(kid(el, "ratio"), "hangul", 100) / 100, spacing: num(kid(el, "spacing"), "hangul") / 100,
        serif: SERIF.test(face), em: WIDTHS.find(([re]) => re.test(face))?.[1] ?? 1, bold: !!kid(el, "bold") || HEAVY.test(face), italic: !!kid(el, "italic"),
        color: colour(el.getAttribute("textColor")), shade: colour(el.getAttribute("shadeColor")), underline: underline === "BOTTOM", strike: /^(SOLID|DASH|DOT|DOUBLE)/.test(kid(el, "strikeout")?.getAttribute("shape") ?? ""), sup, sub,
      };
    }),
    para: table("paraProperties", "paraPr", el => {
      const margin = from(el, "margin");
      const head = from(el, "heading");
      const spacing = from(el, "lineSpacing");
      const value = name => num(kid(margin, name), "value");
      return {
        align: kid(el, "align")?.getAttribute("horizontal") ?? "JUSTIFY", left: value("left"), right: value("right"), indent: value("intent"), before: value("prev"), after: value("next"),
        words: kid(el, "breakSetting")?.getAttribute("breakNonLatinWord") !== "BREAK_WORD",
        line: { type: spacing?.getAttribute("type") ?? "PERCENT", value: num(spacing, "value", 160) },
        head: /NUMBER|OUTLINE|BULLET/.test(head?.getAttribute("type") ?? "") ? { kind: head.getAttribute("type"), id: head.getAttribute("idRef"), level: num(head, "level") } : null,
        frame: kid(el, "border"),
      };
    }),
    border: table("borderFills", "borderFill", el => {
      const brush = kid(kid(el, "fillBrush"), "winBrush");
      const steps = kids(kid(kid(el, "fillBrush"), "gradation"), "color").map(c => colour(c.getAttribute("value"))).filter(Boolean);
      return { left: line(el, "leftBorder"), right: line(el, "rightBorder"), top: line(el, "topBorder"), bottom: line(el, "bottomBorder"), fill: brush ? colour(brush.getAttribute("faceColor")) : steps[0] ?? null };
    }),
    bullet: table("bullets", "bullet", el => el.getAttribute("char") || "●"),
    count(id, level) {
      if (!lists.has(id)) return "";
      if (!counters.has(id)) counters.set(id, createCounter(lists.get(id)));
      return counters.get(id)(level);
    },
  };
}

// ---------- a paragraph: letters and objects, counted as Hangul counts ----------
const SPACES = { nbSpace: " ", fwSpace: " ", hyphen: "-", hypen: "-" };
const OBJECTS = new Set(["tbl", "pic", "rect", "line", "ellipse", "arc", "polygon", "curve", "connectLine", "container", "equation", "chart", "ole", "video", "textart", "unknownObject"]);

function readParagraph(p, doc) {
  const shape = doc.shapes.para.get(p.getAttribute("paraPrIDRef")) ?? { align: "JUSTIFY", left: 0, right: 0, indent: 0, before: 0, after: 0, line: { type: "PERCENT", value: 160 } };
  const out = { el: p, shape, items: [], controls: [], lines: [] };
  let at = 0, first = null;
  const text = (ch, c) => { out.items.push({ at, ch, c, w: advance(ch, c) }); at += ch.length; };
  for (const run of kids(p, "run")) {
    const c = doc.shapes.char.get(run.getAttribute("charPrIDRef")) ?? { size: 1000, ratio: 1, spacing: 0, em: 1 };
    first ??= c;
    for (let el of kids(run)) {
      if (el.localName === "switch") el = kids(kid(el, "case") ?? kid(el, "default"))[0] ?? el;
      const name = el.localName;
      if (name === "t") {
        for (const node of el.childNodes) {
          if (node.nodeType === 3) for (const ch of node.data) text(ch, c);
          else if (node.localName === "tab") { out.items.push({ at, tab: true, c, w: num(node, "width", 2000), leader: num(node, "leader") }); at += 8; }
          else if (node.localName === "lineBreak") { out.items.push({ at, br: true, c, w: 0 }); at += 1; }
          else if (SPACES[node.localName]) text(SPACES[node.localName], c);
        }
      } else if (name === "ctrl") {
        for (const x of kids(el)) {
          out.controls.push({ el: x, at });
          if (x.localName === "autoNum") out.items.push({ at, page: x.getAttribute("numType") === "PAGE", ch: `${kid(x, "autoNumFormat")?.getAttribute("prefixChar") ?? ""}${num(x, "num", 1)}${kid(x, "autoNumFormat")?.getAttribute("suffixChar") ?? ""}`, c, w: advance("0", c) * 2 });
          if (/^(foot|end)Note$/.test(x.localName)) out.items.push({ at, ch: `${num(x, "number", 1)})`, c: { ...c, size: c.size * .6, sup: true }, w: c.size * .5 });
          at += 8;
        }
      } else if (name === "compose") { const say = [...(el.getAttribute("composeText") ?? "")].filter(ch => ch < "\ue000" || ch > "\uf8ff").join(""); out.items.push({ at, ch: say, c, w: c.size }); at += 8; }
      else if (OBJECTS.has(name)) {
        const size = kid(el, "sz");
        const margin = kid(el, "outMargin");
        out.items.push({ at, object: el, inline: num(kid(el, "pos"), "treatAsChar") === 1, c, w: num(size, "width") + num(margin, "left") + num(margin, "right"), h: num(size, "height") });
        at += 8;
      } else if (name !== "secPr") at += 8; else at += 8;
    }
  }
  out.length = at;
  out.c = first ?? { size: 1000, ratio: 1, spacing: 0, em: 1 };
  if (shape.head) {
    const { kind, id, level } = shape.head;
    const say = (kind === "BULLET" ? doc.shapes.bullet.get(id) ?? "●" : doc.shapes.count(kind === "OUTLINE" ? doc.outline : id, level)).replaceAll("\u00ad", "-");
    if (say) out.marker = { ch: `${say} `, c: { ...out.c, underline: false }, w: sum([...`${say} `].map(ch => advance(ch, out.c))) };
  }
  if (!doc.own) out.lines = kids(p, "linesegarray").flatMap(a => kids(a, "lineseg")).map(s => ({
    from: num(s, "textpos"), y: num(s, "vertpos"), h: num(s, "vertsize"), base: num(s, "baseline"), gap: num(s, "spacing"), x: num(s, "horzpos"), w: num(s, "horzsize"), flags: num(s, "flags"),
  })).filter(l => l.h > 0).map((l, i) => {
    // A paragraph whose letters stand on their middles saves that instead of a baseline.
    if (Math.abs(l.base / l.h - .5) < .02) l.base = l.h * .5 + Math.min(l.h, Math.max(...out.items.filter(t => t.ch).map(t => t.c.size), out.c.size * .1)) * .35;
    // The indent is not in the saved position; bit 20 marks the lines that have it.
    const indent = shape.indent < 0 ? (l.flags & 0x100000 || i ? -shape.indent : 0) : i ? 0 : shape.indent;
    return { ...l, x: l.x + indent, w: l.w - indent };
  });
  out.saved = out.lines.length > 0;
  return out;
}

// Lines for a paragraph that has none saved, y counted from its own top.
function breakLines(p, width, doc) {
  const { shape, items } = p;
  const lines = [];
  let i = 0;
  let y = 0;
  do {
    const indent = lines.length ? Math.max(0, -shape.indent) : Math.max(0, shape.indent);
    const x = shape.left + indent;
    const room = width - x - shape.right;
    let used = lines.length ? 0 : p.marker?.w ?? 0;
    const start = i;
    let word = i;
    for (; i < items.length; i++) {
      const it = items[i];
      if (it.object && !it.inline) continue;
      const loose = it.ch === " " || (!shape.words && WIDE.test(it.ch ?? "")) || it.object;
      if (used + it.w > room + (it.ch === " " ? 1e9 : it.c.size * .05) && i > start) {
        if (!loose && word > start) i = word;
        break;
      }
      used += it.w;
      if (loose || !it.ch) word = i + 1;
      if (it.br) { i++; break; }
    }
    const on = items.slice(start, i);
    const size = Math.max(...on.filter(t => t.ch || t.tab).map(t => t.c.size), on.some(t => t.ch) ? 0 : p.c.size);
    const h = Math.max(size, ...on.filter(t => t.inline).map(t => t.h));
    const { type, value } = shape.line;
    const gap = type === "PERCENT" ? size * (value / 100 - 1) : type === "FIXED" ? value - h : type === "BETWEEN_LINES" ? value : Math.max(0, value - h);
    lines.push({ from: on[0]?.at ?? 0, y, h, base: h * .85, gap, x, w: room });
    y += h + gap;
  } while (i < items.length);
  return lines;
}

// ---------- drawing ----------
// One line of text. What it holds is drawn in our font and then made as wide as Hangul
// made it (fit).
function drawLine(p, index, left, top, to, doc) {
  const line = p.lines[index];
  const end = p.lines[index + 1]?.from ?? Infinity;
  const on = p.items.filter(it => it.at >= line.from && it.at < end && !(it.object && !it.inline));
  const marker = index === 0 && p.marker && !p.cont ? p.marker : null;
  while (on.at(-1)?.ch === " ") on.pop();
  const natural = sum(on.map(it => it.w)) + (marker?.w ?? 0);
  const full = p.shape.align === "JUSTIFY" && Number.isFinite(end) && !on.at(-1)?.br && !on.some(it => it.object || it.tab);
  const target = full ? line.w : Math.min(natural, line.w);
  const start = { CENTER: (line.w - target) / 2, RIGHT: line.w - target, DISTRIBUTE: (line.w - target) / 2 }[p.shape.align] ?? 0;
  let x = left + line.x + Math.max(0, start);
  const el = box("ln", 0, top + line.y + line.base);
  const pieces = [];
  let piece = null;
  const add = (ch, c, w) => {
    if (!piece || piece.c !== c) {
      piece = { c, say: "" };
      if (!pieces.at(-1)?.open) pieces.push({ open: true, x, w: 0, parts: [] });
      pieces.at(-1).parts.push(piece);
    }
    piece.say += ch;
    pieces.at(-1).w += w;
    x += w;
  };
  if (marker) add(marker.ch, marker.c, marker.w);
  for (const it of on) {
    if (it.ch) { add(it.page ? String(doc.pageNumber) : it.ch, it.c, it.w); continue; }
    if (it.object) { const o = num(kid(it.object, "outMargin"), "left"); drawObject(it.object, x + o, top + line.y + Math.max(0, line.h - it.h - num(kid(it.object, "outMargin"), "bottom")), to, doc); }
    if (it.tab && it.leader) { const d = box("dots", x, top + line.y + line.base, it.w); to.append(d); }
    x += it.w;
    if (pieces.length) pieces.at(-1).open = false;
    piece = null;
  }
  if (!pieces.length) return;
  for (const { x: at, w, parts } of pieces) {
    const span = document.createElement("span");
    span.style.left = px(at);
    for (const { c, say } of parts) {
      const s = document.createElement("span");
      s.textContent = say;
      s.className = `${c.serif ? "sf" : "gt"}${c.bold ? " b" : ""}${c.italic ? " i" : ""}${c.underline ? " u" : ""}${c.strike ? " k" : ""}`;
      s.style.fontSize = px(c.size);
      if (c.color && c.color !== "#000000") s.style.color = c.color;
      if (c.shade && !/^#f{6}$/i.test(c.shade)) s.style.backgroundColor = c.shade;
      if (c.sup || c.sub) Object.assign(s.style, { position: "relative", top: px(c.sup ? -c.size * .6 : c.size * .2) });
      span.append(s);
    }
    doc.fits.push({ span, width: pieces.length === 1 && full ? line.w : w, ratio: Math.min(1.5, parts[0].c.ratio || 1), full });
    el.append(span);
  }
  to.append(el);
}

// Call once the document is on the page and its fonts are there.
function fit(fits, scale) {
  const widths = fits.map(({ span }) => span.getBoundingClientRect().width / scale);
  const off = [];
  fits.forEach(({ span, width, ratio, full }, i) => {
    const want = width / 75;
    const say = span.textContent;
    const has = widths[i];
    if (!has || !want) return;
    const count = [...say].length;
    const spaces = say.split(" ").length - 1;
    // The letters take what a font this wide or narrow would, the spaces the rest.
    const squeeze = Math.max(.7, Math.min(1.15, ratio * (ratio === 1 && has > want * 1.02 ? Math.max(.85, want / has) : 1)));
    const rest = want / squeeze - has;
    if (full && spaces && rest > 0 && rest / spaces < has / count * 1.2) span.style.wordSpacing = `${(rest / spaces).toFixed(3)}px`;
    else if (count > 1) span.style.letterSpacing = `${(rest / count).toFixed(3)}px`;
    if (squeeze !== 1) span.style.transform = `scaleX(${squeeze.toFixed(4)})`;
    off.push(has / want);
  });
  return off;
}

function picture(el, x, y, w, h, to, doc) {
  const img = document.createElement("img");
  const ref = kid(el, "img")?.getAttribute("binaryItemIDRef");
  const clip = kid(el, "imgClip");
  const dim = kid(el, "imgDim");
  const frame = box("ob", x, y, w, h);
  frame.style.overflow = "hidden";
  const [W, H] = [num(dim, "dimwidth"), num(dim, "dimheight")];
  const [l, r, t, b] = ["left", "right", "top", "bottom"].map(n => num(clip, n));
  if (W && H && r > l && b > t) Object.assign(img.style, { position: "absolute", width: `${W / (r - l) * 100}%`, height: `${H / (b - t) * 100}%`, left: `${-l / (r - l) * 100}%`, top: `${-t / (b - t) * 100}%` });
  doc.pictures.push([img, ref]);
  frame.append(img);
  to.append(frame);
}

const NS = "http://www.w3.org/2000/svg";
function strokes(list, w, h, x, y, to) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "gr");
  Object.assign(svg.style, { left: px(x), top: px(y), width: px(Math.max(w, 1)), height: px(Math.max(h, 1)) });
  const groups = new Map();
  for (const [s, ...at] of list) {
    if (!s) continue;
    const key = `${s.width}|${s.color}|${s.dash}`;
    if (!groups.has(key)) groups.set(key, [s, new Set()]);
    groups.get(key)[1].add(`M${at.slice(0, 2).map(v => (v / 75).toFixed(2))}L${at.slice(2).map(v => (v / 75).toFixed(2))}`);
  }
  for (const [s, d] of groups.values()) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", [...d].join(""));
    path.setAttribute("stroke", s.color);
    path.style.strokeWidth = `max(${px(s.width)}, var(--hair))`;
    if (s.dash) path.setAttribute("stroke-dasharray", s.dash);
    svg.append(path);
  }
  to.append(svg);
}

function drawObject(el, x, y, to, doc) {
  const name = el.localName;
  const size = [kid(el, "sz"), kid(el, "curSz"), kid(el, "orgSz")].find(s => num(s, "width") || num(s, "height"));
  const [w, h] = [num(size, "width"), num(size, "height")];
  if (name === "tbl") {
    const t = layTable(el, doc);
    drawRows(t, 0, t.rows.length, x, y, to, doc);
    return;
  }
  if (name === "pic") return picture(el, x, y, w, h, to, doc);
  if (name === "container") {
    const org = kid(el, "orgSz");
    const [sx, sy] = [w / (num(org, "width") || w || 1), h / (num(org, "height") || h || 1)];
    for (const c of kids(el)) if (OBJECTS.has(c.localName)) {
      const o = kid(c, "offset");
      drawObject(c, x + num(o, "x") * sx, y + num(o, "y") * sy, to, doc);
    }
    return;
  }
  const shape = kid(el, "lineShape");
  const line = (shape?.getAttribute("style") ?? "NONE") === "NONE" ? null : { width: Math.max(num(shape, "width"), 20), color: colour(shape.getAttribute("color")) ?? "#000", dash: /DASH/.test(shape.getAttribute("style")) ? "4 2" : null };
  if (name === "line" || name === "connectLine") return strokes([[line, 0, 0, w, h]], w, h, x, y, to);
  if (/^(equation|chart|ole|video)$/.test(name)) {
    const mark = box("ob mark", x, y, w, h);
    mark.textContent = { equation: "[수식]", chart: "[차트]", ole: "[개체]", video: "[동영상]" }[name];
    to.append(mark);
    return;
  }
  const o = box("ob", x, y, w, h);
  const fill = colour(kid(kid(el, "fillBrush"), "winBrush")?.getAttribute("faceColor"));
  if (fill) o.style.backgroundColor = fill;
  if (line) { o.style.border = `max(${px(line.width)}, var(--hair)) solid ${line.color}`; }
  if (name === "ellipse") o.style.borderRadius = "50%";
  else if (num(el, "ratio")) o.style.borderRadius = px(Math.min(w, h) * num(el, "ratio") / 200);
  to.append(o);
  const say = kid(el, "drawText");
  if (!say) return;
  const m = kid(say, "textMargin");
  const inner = layCell(kid(say, "subList"), w - num(m, "left") - num(m, "right"), doc);
  const room = h - num(m, "top") - num(m, "bottom");
  const down = { CENTER: (room - inner.height) / 2, BOTTOM: room - inner.height }[kid(say, "subList")?.getAttribute("vertAlign")] ?? 0;
  drawBlocks(inner.parts[0], x + num(m, "left"), y + num(m, "top") + Math.max(0, down), to, doc);
}

// ---------- text inside something: no pages, but a cell may go on at the next top ----------
function layCell(holder, width, doc) {
  const parts = [[]];
  const heights = [0];
  let end = 0, last = -1;
  for (const el of kids(holder, "p")) {
    const p = readParagraph(el, doc);
    if (!p.saved) {
      p.lines = breakLines(p, width, doc);
      const top = end + (parts.at(-1).length ? p.shape.before : 0);
      for (const l of p.lines) l.y += top;
    }
    let from = 0;
    p.lines.forEach((l, i) => {
      if (p.saved && l.y < last && i >= from) { // the next page
        if (i > from) parts.at(-1).push({ p, from, to: i });
        from = i;
        parts.push([]);
        heights.push(0);
      }
      last = l.y;
      end = l.y + l.h + Math.max(0, l.gap);
      heights[heights.length - 1] = Math.max(heights.at(-1), l.y + l.h);
    });
    if (!p.saved) end += p.shape.after;
    // An object the text goes around keeps its room in the cell.
    for (const it of p.items) if (it.object && !it.inline && kid(it.object, "pos")?.getAttribute("flowWithText") === "1") heights[heights.length - 1] = Math.max(heights.at(-1), (p.lines[0]?.y ?? 0) + num(kid(it.object, "pos"), "vertOffset") + it.h);
    parts.at(-1).push({ p, from, to: p.lines.length });
  }
  return { parts, heights, height: heights[0], width };
}

function drawBlocks(blocks, x, y, to, doc) {
  for (const { p, from, to: end } of blocks) {
    for (let i = from; i < end; i++) drawLine(p, i, x, y, to, doc);
    if (!from) for (const it of p.items) if (it.object && !it.inline) {
      const pos = kid(it.object, "pos");
      drawObject(it.object, x + across(pos, it, 0, p.lines[0]?.w ?? 0), y + (p.lines[0]?.y ?? 0) + num(pos, "vertOffset"), to, doc);
    }
  }
}
const across = (pos, it, from, room) => from + ({ CENTER: (room - it.w) / 2, RIGHT: room - it.w }[pos?.getAttribute("horzAlign")] ?? 0) + (pos?.getAttribute("horzAlign") === "RIGHT" ? -1 : 1) * num(pos, "horzOffset");

// ---------- tables ----------
function layTable(el, doc) {
  const cells = kids(el, "tr").flatMap(tr => kids(tr, "tc")).map(tc => {
    const [at, span, size] = ["cellAddr", "cellSpan", "cellSz"].map(n => kid(tc, n));
    const m = num(tc, "hasMargin") ? kid(tc, "cellMargin") : kid(el, "inMargin") ?? kid(tc, "cellMargin");
    return { tc, row: num(at, "rowAddr"), col: num(at, "colAddr"), rows: num(span, "rowSpan", 1) || 1, cols: num(span, "colSpan", 1) || 1, w: num(size, "width"), h: num(size, "height"), m: ["top", "right", "bottom", "left"].map(n => num(m, n)), head: num(tc, "header") };
  });
  const count = Math.max(...cells.map(c => c.row + c.rows));
  const cols = new Array(Math.max(...cells.map(c => c.col + c.cols)) + 1).fill(undefined);
  cols[0] = 0;
  // Where the columns begin, from cells that start or end there.
  for (let again = true; again;) {
    again = false;
    for (const c of cells) {
      if (cols[c.col] !== undefined && cols[c.col + c.cols] === undefined) { cols[c.col + c.cols] = cols[c.col] + c.w; again = true; }
      if (cols[c.col] === undefined && cols[c.col + c.cols] !== undefined) { cols[c.col] = cols[c.col + c.cols] - c.w; again = true; }
    }
  }
  const rows = Array.from({ length: count }, () => ({ h: 0, parts: 1, pieces: [] }));
  for (const c of cells) {
    c.in = layCell(kid(c.tc, "subList"), c.w - c.m[1] - c.m[3], doc);
    c.fill = doc.shapes.border.get(c.tc.getAttribute("borderFillIDRef"));
    c.need = c.in.heights.map(h => h + c.m[0] + c.m[2]);
    if (c.rows === 1) {
      const row = rows[c.row];
      if (c.need.length > row.parts) { row.parts = c.need.length; row.pieces = []; }
      if (c.need.length === row.parts) c.need.forEach((h, i) => { row.pieces[i] = Math.max(row.pieces[i] ?? 0, h); });
      row.h = Math.max(row.h, c.h, row.parts > 1 ? 0 : c.need[0]);
    }
  }
  for (const c of [...cells].sort((a, b) => a.rows - b.rows)) if (c.rows > 1) {
    const have = sum(rows.slice(c.row, c.row + c.rows).map(r => r.h));
    const need = Math.max(c.h, c.need[0]);
    if (need > have + 1) rows[c.row + c.rows - 1].h += need - have;
  }
  const size = kid(el, "sz");
  return { el, cells, cols, rows, width: cols.at(-1) ?? num(size, "width"), height: sum(rows.map(r => r.h)), heads: el.getAttribute("repeatHeader") === "1" ? rows.findIndex((_, i) => !cells.some(c => c.row === i && c.head)) : 0, split: el.getAttribute("pageBreak") };
}

// Rows from..to, the first perhaps only from its part `part` on.
function drawRows(t, from, to, x, y, el, doc, { part = 0, upto } = {}) {
  const list = [];
  const tops = [0];
  for (let r = from; r < to; r++) {
    const row = t.rows[r];
    const split = row.parts > 1 && (r === from ? part : 0) + (r === to - 1 && upto !== undefined ? 1 : 0) > 0;
    tops.push(tops.at(-1) + (row.parts > 1 ? (r === to - 1 && upto !== undefined ? upto : row.pieces[(r === from ? part : 0)]) ?? row.h : split ? row.pieces[0] : row.h));
  }
  const at = r => tops[Math.max(0, Math.min(to, r) - from)];
  const h = tops.at(-1);
  for (const c of t.cells) {
    if (c.row >= to || c.row + c.rows <= from) continue;
    const [cx, cy, cw, ch] = [t.cols[c.col] ?? 0, at(c.row), c.w, at(c.row + c.rows) - at(c.row)];
    const { fill } = c;
    if (fill?.fill) { const b = box("ob", x + cx, y + cy, cw, ch); b.style.backgroundColor = fill.fill; el.append(b); }
    const first = c.row >= from;
    const p = first ? (c.row === from ? part : 0) : -1;
    const blocks = p >= 0 ? c.in.parts[Math.min(p, c.in.parts.length)] : null;
    if (blocks) {
      const room = ch - c.m[0] - c.m[2];
      const own = c.in.heights[p];
      const down = { CENTER: (room - own) / 2, BOTTOM: room - own }[kid(c.tc, "subList")?.getAttribute("vertAlign")] ?? 0;
      drawBlocks(blocks, x + cx + c.m[3], y + cy + c.m[0] + Math.max(0, down), el, doc);
    }
    if (fill) list.push([fill.top, cx, cy, cx + cw, cy], [fill.bottom, cx, cy + ch, cx + cw, cy + ch], [fill.left, cx, cy, cx, cy + ch], [fill.right, cx + cw, cy, cx + cw, cy + ch]);
  }
  strokes(list, t.width, h, x, y, el);
  return h;
}

// ---------- pages ----------
function laySection(root, doc) {
  const sec = root.getElementsByTagNameNS("*", "secPr")[0];
  doc.outline = sec?.getAttribute("outlineShapeIDRef");
  const pr = kid(sec, "pagePr");
  const m = kid(pr, "margin");
  const turned = pr?.getAttribute("landscape") === "NARROWLY";
  const [W, H] = [num(pr, turned ? "height" : "width", 59528), num(pr, turned ? "width" : "height", 84188)];
  const edge = Object.fromEntries(["left", "right", "top", "bottom", "header", "footer", "gutter"].map(n => [n, num(m, n)]));
  const body = { x: edge.left + edge.gutter, y: edge.top + edge.header, w: W - edge.left - edge.right - edge.gutter, h: H - edge.top - edge.bottom - edge.header - edge.footer };
  const marks = { headers: [], footers: [], number: null };
  const start = num(kid(sec, "startNum"), "page");
  if (start) doc.pageNumber = start - 1;
  let page, notes, cols = { count: 1, gap: 0, w: body.w }, col = 0;
  const closePage = () => {
    if (!page) return;
    const even = doc.pageNumber % 2 === 0;
    const hide = { header: notes.hide && num(notes.hide, "hideHeader"), footer: notes.hide && num(notes.hide, "hideFooter"), number: notes.hide && num(notes.hide, "hidePageNum") };
    const area = (list, y, h, bottom) => {
      const el = list.findLast(x => { const t = x.getAttribute("applyPageType"); return t === "BOTH" || !t || t === (even ? "EVEN" : "ODD"); });
      if (!el) return;
      const own = kid(el, "subList");
      const inner = layCell(own, body.w, doc);
      drawBlocks(inner.parts[0], body.x, y + (own?.getAttribute("vertAlign") === "BOTTOM" || bottom ? Math.max(0, h - inner.height) : 0), page, doc);
    };
    if (!hide.header) area(marks.headers, edge.top, edge.header);
    if (!hide.footer) area(marks.footers, H - edge.bottom - edge.footer, edge.footer);
    if (marks.number && !hide.number) {
      const where = marks.number.getAttribute("pos") ?? "";
      const side = marks.number.getAttribute("sideChar") || "";
      if (where !== "NONE") {
        const el = box("no", body.x, /TOP/.test(where) ? edge.top : H - edge.bottom - Math.max(edge.footer / 2, 500) - 500, body.w, 1000);
        el.style.textAlign = /LEFT/.test(where) ? "left" : /RIGHT/.test(where) ? "right" : "center";
        el.textContent = `${side} ${doc.pageNumber} ${side}`.trim();
        page.append(el);
      }
    }
    let y = body.y + body.h - sum(notes.list.map(n => n.height + 300));
    if (notes.list.length) page.append(box("rule", body.x, y - 400, body.w / 3));
    for (const n of notes.list) { drawBlocks(n.parts[0], body.x, y, page, doc); y += n.height + 300; }
  };
  const open = () => {
    closePage();
    doc.pageNumber = (doc.pageNumber ?? 0) + 1;
    page = box("pg", 0, 0, W, H);
    page.style.position = "relative";
    doc.pages.push(page);
    doc.sizes.push([W, H, body]);
    notes = { list: [], hide: null };
    col = 0;
    end = 0;
    last = null;
  };
  let last = null; // the line before, unless a table stands between
  let end = 0; // of what stands above, in the column
  const next = () => { if (++col >= cols.count) open(); end = 0; last = null; };
  open();
  const left = () => body.x + col * (cols.w + cols.gap);

  kids(root, "p").forEach((el, index) => {
    const p = readParagraph(el, doc);
    if (index && num(el, "pageBreak")) open();
    else if (index && num(el, "columnBreak")) next();
    for (const { el: c } of p.controls) {
      if (c.localName === "header") marks.headers.push(c);
      else if (c.localName === "footer") marks.footers.push(c);
      else if (c.localName === "pageNum") marks.number = c;
      else if (c.localName === "pageHiding") notes.hide = c;
      else if (c.localName === "newNum" && c.getAttribute("numType") === "PAGE") doc.pageNumber = num(c, "num", 1);
      else if (c.localName === "colPr") { const count = num(c, "colCount", 1) || 1; const gap = num(c, "sameGap"); if (count !== cols.count) { cols = { count, gap, w: (body.w - gap * (count - 1)) / count }; if (col) col = 0; } }
    }
    const top = end + (end ? p.shape.before : 0);
    if (!p.saved) { p.lines = breakLines(p, cols.w, doc); for (const l of p.lines) l.y += top; }
    // Tables and objects the text stands clear of.
    const floats = p.items.filter(it => it.object && !it.inline);
    const clear = floats.filter(it => it.object.localName === "tbl" && it.object.getAttribute("textWrap") === "TOP_AND_BOTTOM" && kid(it.object, "pos")?.getAttribute("vertRelTo") === "PARA");
    let begun = false;
    const place = (it, y) => {
      const pos = kid(it.object, "pos");
      const [v, hz] = [pos?.getAttribute("vertRelTo"), pos?.getAttribute("horzRelTo")];
      const [vx, vy, vw, vh] = v === "PAPER" ? [0, 0, W, H] : [0, body.y, 0, body.h];
      const down = { CENTER: (vh - it.h) / 2, BOTTOM: vh - it.h }[pos?.getAttribute("vertAlign")] ?? 0;
      const sign = pos?.getAttribute("vertAlign") === "BOTTOM" ? -1 : 1;
      const at = v === "PARA" ? body.y + y + num(pos, "vertOffset") : vy + down + sign * num(pos, "vertOffset");
      const x = hz === "PAPER" ? across(pos, it, 0, W) : hz === "PAGE" ? across(pos, it, body.x, body.w) : across(pos, it, left(), cols.w);
      const under = it.object.getAttribute("textWrap") === "BEHIND_TEXT";
      const layer = box(under ? "un" : "ov", 0, 0);
      drawObject(it.object, x + num(kid(it.object, "outMargin"), "left"), at, layer, doc);
      page.append(layer);
    };
    // A table from y on, over as many pages as it takes. Returns where it ends.
    const flow = (t, x, y) => {
      let from = 0, part = 0, heads = 0;
      const room = body.h * 1.005;
      for (let guard = 0; from < t.rows.length && guard < 400; guard++) {
        let to = from, h = heads, upto;
        while (to < t.rows.length) {
          const row = t.rows[to];
          const first = to === from ? part : 0;
          const own = row.parts > 1 ? row.pieces[first] : row.h;
          const more = row.parts > 1 && first < row.parts - 1;
          if (y + h + (more ? 0 : own) > room && (y + h > 0 && (to > from || y > heads))) break;
          h += own;
          to++;
          if (more) { upto = Math.max(own, Math.min(body.h - y - h + own, body.h)); part = first + 1; break; }
          part = 0;
        }
        if (to > from || upto !== undefined) {
          if (heads && guard) drawRows(t, 0, t.heads, x(), body.y + y, page, doc);
          const startPart = upto !== undefined && to - 1 === from ? part - 1 : t.partAt ?? 0;
          const drawn = drawRows(t, from, to, x(), body.y + y + (guard ? heads : 0), page, doc, { part: startPart, upto });
          t.partAt = upto !== undefined ? part : 0;
          if (upto === undefined && to >= t.rows.length) return y + (guard ? heads : 0) + drawn;
          from = upto !== undefined ? to - 1 : to;
        }
        next();
        y = 0;
        heads = t.heads > 0 && t.heads < from ? sum(t.rows.slice(0, t.heads).map(r => r.h)) : 0;
      }
      return y;
    };
    const tables = y => {
      for (const it of clear) {
        const t = layTable(it.object, doc);
        const pos = kid(it.object, "pos");
        const m = kid(it.object, "outMargin");
        let at = y + num(pos, "vertOffset") + num(m, "top");
        if (at + t.height > body.h * 1.01 && (t.split === "NONE" || t.height < body.h * .1 && t.rows.length < 2) && at > 0) { next(); at = 0; }
        y = flow(t, () => across(pos, { w: t.width }, left(), cols.w), at) + num(m, "bottom");
      }
      return y;
    };
    const tall = sum(clear.map(it => it.h));
    p.lines.forEach((l, i) => {
      if (!p.saved && l.y + l.h > body.h * 1.002 && end > 0) { const back = l.y; next(); for (const r of p.lines.slice(i)) r.y -= back; }
      if (!begun && clear.length && (!p.saved || l.y - top > tall * .5 || l.y < top - 100)) { // the tables stand above
        const was = doc.pages.length * 100 + col;
        end = tables(top);
        if (!p.saved) { const by = end - l.y; for (const r of p.lines) r.y += by; }
        else if (l.y < end - Math.max(1500, l.h) && doc.pages.length * 100 + col === was) { next(); }
        clear.length = 0;
      } else if (p.saved && end && (last ? l.y < last.y - (l.y < body.h / 2 ? 0 : last.h) || (l.y === last.y && last.h > body.h * .3) : l.y < end - 1500)) next();
      if (!begun) for (const it of floats) if (!(it.object.localName === "tbl" && clear.includes(it)) && !(it.object.localName === "tbl" && it.object.getAttribute("textWrap") === "TOP_AND_BOTTOM" && kid(it.object, "pos")?.getAttribute("vertRelTo") === "PARA")) place(it, l.y);
      begun = true;
      last = l;
      // A table in the line that is taller than what is left of the page.
      const big = p.items.find(it => it.inline && it.object.localName === "tbl" && it.at >= l.from && it.at < (p.lines[i + 1]?.from ?? Infinity) && (l.y + it.h > body.h * 1.03));
      if (big) {
        const t = layTable(big.object, doc);
        const room = l.w - t.width;
        const x = { CENTER: room / 2, RIGHT: room }[p.shape.align] ?? 0;
        end = flow(t, () => left() + l.x + x, l.y);
        last = null;
        return;
      }
      drawLine(p, i, left(), body.y, page, doc);
      end = l.y + l.h + Math.max(0, l.gap);
      for (const { el: c, at } of p.controls) if (c.localName === "footNote" && at >= l.from && at < (p.lines[i + 1]?.from ?? Infinity)) notes.list.push(layCell(kid(c, "subList"), body.w, doc));
    });
    if (clear.length) { end = tables(p.lines.at(-1) && p.saved ? p.lines[0].y : top); last = null; }
    if (!p.saved) end += p.shape.after;
  });
  closePage();
}

const yes = xml => new DOMParser().parseFromString(xml.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, ""), "text/xml").documentElement;

// { element, pages, sizes, settle(scale) } — put element on the page, then settle.
export async function open(bytes, { own = false } = {}) {
  const zip = openZip(bytes);
  const xml = async name => yes(new TextDecoder().decode(await zip.read(name)));
  const doc = { own, shapes: readShapes(await xml("Contents/header.xml")), pages: [], sizes: [], fits: [], pictures: [] };
  const order = n => Number(n.match(/(\d+)\.xml$/)[1]);
  for (const name of zip.names.filter(n => /^Contents\/section\d+\.xml$/i.test(n)).sort((a, b) => order(a) - order(b))) laySection(await xml(name), doc);
  const element = document.createElement("div");
  element.className = "paper";
  element.append(...doc.pages);
  const package_ = zip.has("Contents/content.hpf") ? await xml("Contents/content.hpf") : null;
  const files = new Map(kids(kid(package_, "manifest"), "item").map(i => [i.getAttribute("id"), i.getAttribute("href")]));
  const urls = new Map();
  for (const [img, ref] of doc.pictures) {
    const name = [files.get(ref), `Contents/${files.get(ref)}`].find(n => n && zip.has(n));
    if (!name) continue;
    if (!urls.has(name)) urls.set(name, zip.read(name).then(b => URL.createObjectURL(new Blob([b], { type: { png: "image/png", bmp: "image/bmp", gif: "image/gif", svg: "image/svg+xml" }[name.split(".").pop().toLowerCase()] ?? "image/jpeg" }))));
    img.src = await urls.get(name);
  }
  return { element, pages: doc.pages, sizes: doc.sizes, settle: scale => fit(doc.fits, scale) };
}
