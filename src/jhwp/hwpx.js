// HWPX (a ZIP of XML) -> the document model.
import { createCounter } from "./numbering.js";
import { JhwpError, LIMITS, TO_RIGHT } from "./model.js";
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
  const budget = { cells: LIMITS.tableCells };
  const sections = [];
  for (const name of files.sections) {
    const root = await xml(name);
    sections.push(readSection(root, shapes, budget));
    await new Promise(resolve => setTimeout(resolve)); // let the screen breathe between sections
  }
  const images = new Map([...files.images].map(([ref, name]) => [ref, () => zip.read(name)]));
  return { format: "hwpx", sections, images };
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
      levels[number(head, "level", 1) - 1] = { start: number(head, "start", 1), format: head.getAttribute("numFormat"), text: head.textContent.trim() };
    }
    return levels;
  });
  return {
    text: table("charProperties", "charPr", readTextStyle),
    paragraph: table("paraProperties", "paraPr", readParagraphStyle),
    border: table("borderFills", "borderFill", readBorder),
    bullet: table("bullets", "bullet", el => (number(el, "useImage") ? "•" : el.getAttribute("char") ?? "")),
    nextNumber(id, level) {
      if (!lists.has(id)) return "";
      if (!counters.has(id)) counters.set(id, createCounter(lists.get(id)));
      return counters.get(id)(level);
    },
  };
}

const LINES = /^(SOLID|DASH|DOT|DASH_DOT|DASH_DOT_DOT|LONG_DASH|CIRCLE|DOUBLE_SLIM|SLIM_THICK|THICK_SLIM|SLIM_THICK_SLIM|WAVE|DOUBLEWAVE)$/;

function readTextStyle(el) {
  const style = {};
  const size = points(el, "height") * number(child(el, "relSz"), "hangul", 100) / 100;
  if (size > 0) style.size = size;
  for (const name of ["bold", "italic"]) if (child(el, name)) style[name] = true;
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

function readParagraphStyle(el) {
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
  const margin = from("margin");
  const left = points(child(margin, "left"), "value");
  const indent = points(child(margin, "intent"), "value");
  if (left > 0) style.left = left;
  if (indent) style.indent = indent;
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
    return { width: number(line, "width", .1) * 72 / 25.4, color: colour(line.getAttribute("color")) ?? "#000000" };
  };
  const borders = { top: side("top"), right: side("right"), bottom: side("bottom"), left: side("left") };
  return { fill: readFill(el), borders: Object.values(borders).some(Boolean) ? borders : null };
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
  const section = { blocks: [], headers: [], footers: [] };
  const outlineList = root.getElementsByTagNameNS("*", "secPr")[0]?.getAttribute("outlineShapeIDRef");
  let deleted = false; // inside text removed with change tracking on
  let marked = null; // highlighter colour
  let depth = 0;
  const links = []; // fields that are open, innermost last

  const list = holder => {
    if (!holder) return [];
    if (++depth > LIMITS.depth) throw new JhwpError("표나 글상자가 너무 깊게 겹쳐 있어 읽을 수 없습니다.");
    const out = [];
    for (const p of children(holder, "p")) {
      const read = paragraph(p);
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
      const marker = head.kind === "BULLET" ? shapes.bullet.get(head.id)
        : shapes.nextNumber(head.kind === "OUTLINE" ? outlineList : head.id, head.level);
      if (marker?.trim()) out.marker = marker.trim().replaceAll("\u00ad", "-"); // on its own it would be invisible
    }
    const open = links.length;
    inlines();
    links.length = Math.min(links.length, open); // a field left open must not link the rest
    return startedDeleted && deleted && !out.inlines.length ? null : out;
  }

  function addText(value, style, out, more) {
    if (!value) return;
    const href = links.findLast(link => link.href)?.href;
    const look = marked ? { ...style, background: marked } : style;
    const last = out.at(-1);
    if (!more && last?.type === "text" && !last.shape && last.style === look && last.href === href) last.text += value;
    else out.push({ type: "text", text: value, ...(look && { style: look }), ...(href && { href }), ...more });
  }

  function textOf(node, style, out) {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) { if (!deleted) addText(c.data, style, out); continue; }
      if (c.nodeType !== 1) continue;
      const name = c.localName;
      if (name === "deleteBegin" || name === "deleteEnd") deleted = name === "deleteBegin";
      else if (name === "markpenBegin") marked = highlight(c);
      else if (name === "markpenEnd") marked = null;
      else if (!deleted && name === "tab") addText(/^(1|2|RIGHT)$/.test(c.getAttribute("type")) && !/^(0|NONE)$/.test(c.getAttribute("leader") ?? "0") ? TO_RIGHT : "\t", style, out);
      else if (!deleted && SPACES[name]) addText(SPACES[name], style, out);
      if (c.firstChild) textOf(c, style, out);
    }
  }
  const highlight = el => { const c = colour(el.getAttribute("color")); return c === "#ffffff" ? null : c; };

  function inline(el, style, out) {
    const name = el.localName;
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

  function control(el, out) {
    const name = el.localName;
    if (name === "header" || name === "footer") section[`${name}s`].push(list(child(el, "subList")));
    else if (name === "footNote" || name === "endNote") {
      out.push({ type: "note", kind: name.toLowerCase(), number: number(el, "number") || undefined, blocks: list(child(el, "subList")) });
    } else if (name === "fieldBegin") {
      links.push({ id: el.getAttribute("id"), href: el.getAttribute("type") === "HYPERLINK" ? fieldAddress(el) : null });
      if (child(el, "subList")) out.push({ type: "note", kind: "memo", blocks: list(child(el, "subList")) });
    } else if (name === "fieldEnd") {
      const at = links.findLastIndex(link => link.id === el.getAttribute("beginIDRef"));
      if (at >= 0) links.splice(at);
    } else if (name === "autoNum" && !/NOTE$/.test(el.getAttribute("numType") ?? "")) {
      const format = child(el, "autoNumFormat");
      out.push({ type: "number", text: `${format?.getAttribute("prefixChar") ?? ""}${number(el, "num", 1)}${format?.getAttribute("suffixChar") ?? ""}` });
    }
  }

  function table(el) {
    const cells = [];
    const zones = children(child(el, "cellzoneList"), "cellzone");
    for (const tc of children(el, "tr").flatMap(tr => children(tr, "tc"))) {
      if (--budget.cells < 0) throw new JhwpError("표가 너무 커서 이 화면에서는 읽을 수 없습니다.");
      const [at, span, size] = ["cellAddr", "cellSpan", "cellSz"].map(name => child(tc, name));
      const inner = child(tc, "subList");
      const [row, col] = [number(at, "rowAddr"), number(at, "colAddr")];
      const { fill, borders } = shapes.border.get(tc.getAttribute("borderFillIDRef")) ?? {};
      const zone = fill ? null : zones.findLast(z => row >= number(z, "startRowAddr") && row <= number(z, "endRowAddr") && col >= number(z, "startColAddr") && col <= number(z, "endColAddr"));
      const colour = fill ?? shapes.border.get(zone?.getAttribute("borderFillIDRef"))?.fill;
      const vertical = { CENTER: "middle", BOTTOM: "bottom" }[inner?.getAttribute("vertAlign")];
      cells.push({
        row, col, rowSpan: Math.max(1, number(span, "rowSpan", 1)), colSpan: Math.max(1, number(span, "colSpan", 1)),
        width: points(size, "width"), height: points(size, "height"),
        ...(number(tc, "header") && { header: true }), ...(colour && { fill: colour }), ...(borders && { borders }), ...(vertical && { vertical }),
        blocks: list(inner),
      });
    }
    return { type: "table", rows: number(el, "rowCnt"), cols: number(el, "colCnt"), cells, inLine: inLine(el) };
  }

  function picture(el) {
    const size = ["sz", "curSz", "orgSz"].map(name => child(el, name)).find(s => number(s, "width") > 0 && number(s, "height") > 0);
    const [clip, full] = [child(el, "imgClip"), child(el, "imgDim")];
    const out = {
      type: "image", ref: child(el, "img")?.getAttribute("binaryItemIDRef") ?? "", width: points(size, "width"), height: points(size, "height"),
      inLine: inLine(el),
    };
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
      const line = child(el, "lineShape")?.getAttribute("style") ?? "NONE";
      const fill = readFill(el);
      out.push({ type: "textbox", blocks: list(child(box, "subList")), ...(fill && { fill }), ...(line !== "NONE" && { line: true }), inLine: inLine(el), ...caption(el) });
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
  return section;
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
