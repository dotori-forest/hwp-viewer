// Reads HWPX into the shared model for comparing engines. Deliberately separate
// from src/jhwp, so a mistake there cannot hide in the reference as well.
import zlib from "node:zlib";

export function unzip(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a ZIP");
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const [method, packed, nameLength] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28)];
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    files.set(name, () => {
      const data = buf.subarray(start, start + packed);
      return method === 8 ? zlib.inflateRawSync(data) : data;
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return files;
}

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const unescape = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e] ?? all);

// { name, attrs, children: (node | string)[] } with namespace prefixes dropped.
export function parseXml(xml) {
  const root = { name: "", attrs: {}, children: [] };
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([^\s\/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m; (m = token.exec(xml));) {
    const top = stack.at(-1);
    if (m[1] !== undefined) top.children.push(m[1]);
    else if (m[6] !== undefined) top.children.push(unescape(m[6]));
    else if (m[3]) {
      if (m[2]) { stack.pop(); continue; }
      const attrs = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].replace(/^.*:/, "")] = unescape(a[2] ?? a[3]);
      const node = { name: m[3].replace(/^.*:/, ""), attrs, children: [] };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  return root;
}

const kids = (node, name) => node.children.filter(c => c.name === name);
const kid = (node, name) => node.children.find(c => c.name === name);
const SHAPES = new Set(["rect", "ellipse", "arc", "polygon", "curve", "line", "connectLine", "container", "unknownObject", "textart"]);
const SPECIAL = { tab: "\t", lineBreak: "\n", nbSpace: "\u00a0", fwSpace: " ", hypen: "\u00ad", hyphen: "\u00ad" };

export function readHwpx(bytes) {
  const files = unzip(bytes);
  const names = [...files.keys()].filter(n => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/)));
  if (!names.length) throw new Error("no sections");
  const masters = [...files.keys()].filter(n => /masterpage\d+\.xml$/i.test(n)).map(n => bare(parseXml(files.get(n)().toString("utf8"))));
  return { format: "hwpx", sections: names.map(n => readSection(parseXml(files.get(n)().toString("utf8")).children.find(c => c.name === "sec"), masters)) };
}

// All the text under a node, without its spaces.
const bare = node => (node.name === "t" ? node.children.filter(c => typeof c === "string") : node.children.filter(c => c.children).map(bare)).join("").replace(/\s/g, "");
const find = (node, name) => { for (const c of node.children) if (c.children) { const hit = c.name === name ? c : find(c, name); if (hit) return hit; } };

function readSection(sec, masters) {
  const paper = find(sec, "pagePr")?.attrs ?? {};
  // A drawing behind a whole page that repeats the text of a master page is decoration.
  const decorates = node => {
    const size = kid(node, "sz")?.attrs;
    if (node.attrs?.textWrap !== "BEHIND_TEXT" || !size || size.width <= paper.width * .8 || size.height <= paper.height * .8) return false;
    const text = bare(node);
    return text !== "" && masters.some(m => m.includes(text));
  };
  let deleted = false; // inside text removed with change tracking on, which readers do not see
  const section = { blocks: [], headers: [], footers: [] };
  const list = node => (node ? kids(node, "p").map(paragraph) : []);
  const caption = node => { const c = kid(node, "caption"); return c ? { caption: list(kid(c, "subList")) } : {}; };

  function paragraph(p) {
    const inlines = [];
    for (const run of kids(p, "run")) for (const c of run.children) {
      if (typeof c === "string") continue;
      if (kids(sec, "p").includes(p) && decorates(c)) {
        const own = [];
        inline(c, own);
        section.headers.push([{ type: "paragraph", inlines: own }]);
      } else inline(c, inlines);
    }
    return { type: "paragraph", inlines };
  }
  function inline(node, out) {
    const { name } = node;
    if (name === "deleteBegin" || name === "deleteEnd") { deleted = name === "deleteBegin"; return; }
    if (deleted && name !== "t") return;
    if (name === "t") {
      let text = "";
      const read = n => n.children.forEach(c => {
        if (c.name === "deleteBegin" || c.name === "deleteEnd") deleted = c.name === "deleteBegin";
        else if (!deleted) text += typeof c === "string" ? c : SPECIAL[c.name] ?? "";
        if (c.children) read(c);
      });
      read(node);
      if (text) out.push({ type: "text", text });
    } else if (name === "tbl") {
      const cells = kids(node, "tr").flatMap(tr => kids(tr, "tc")).map(tc => {
        const addr = kid(tc, "cellAddr")?.attrs ?? {};
        const span = kid(tc, "cellSpan")?.attrs ?? {};
        return { row: +addr.rowAddr, col: +addr.colAddr, rowSpan: +(span.rowSpan ?? 1), colSpan: +(span.colSpan ?? 1), blocks: list(kid(tc, "subList")) };
      });
      out.push({ type: "table", rows: +node.attrs.rowCnt, cols: +node.attrs.colCnt, cells, ...caption(node) });
    } else if (name === "pic") out.push({ type: "image", ref: kid(node, "img")?.attrs.binaryItemIDRef ?? "", ...caption(node) });
    else if (name === "equation") out.push({ type: "placeholder", what: "equation", ...caption(node) });
    else if (name === "chart" || name === "ole" || name === "video") out.push({ type: "placeholder", what: name, ...caption(node) });
    else if (SHAPES.has(name)) {
      const box = kid(node, "drawText");
      if (box) out.push({ type: "textbox", blocks: list(kid(box, "subList")), ...caption(node) });
      else if (name !== "container") out.push({ type: "placeholder", what: "drawing", ...caption(node) });
      if (name === "container") {
        node.children.forEach(c => typeof c !== "string" && c.name !== "caption" && inline(c, out));
        if (kid(node, "caption")) out.push({ type: "textbox", blocks: caption(node).caption });
      }
    } else if (name === "switch") {
      const pick = kid(node, "case") ?? kid(node, "default"); // the same object saved twice
      pick?.children.forEach(c => typeof c !== "string" && inline(c, out));
    } else if (name === "compose") out.push({ type: "text", text: node.attrs.composeText ?? "" });
    else if (name === "dutmal") out.push({ type: "text", text: ["mainText", "subText"].map(n => kid(node, n)?.children.join("") ?? "").join("") });
    else if (name === "ctrl") {
      for (const c of node.children) {
        if (c.name === "header" || c.name === "footer") section[`${c.name}s`].push(list(kid(c, "subList")));
        else if (c.name === "fieldBegin" && kid(c, "subList")) out.push({ type: "note", kind: "memo", blocks: list(kid(c, "subList")) });
        else if (c.name === "footNote" || c.name === "endNote") out.push({ type: "note", kind: c.name.toLowerCase(), blocks: list(kid(c, "subList")) });
      }
    }
  }
  section.blocks = kids(sec, "p").map(paragraph);
  return section;
}
