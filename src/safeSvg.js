// Page SVGs are built from an untrusted document: only what rhwp draws pages with is
// kept, nothing may load from elsewhere, and ids get a prefix because every page reuses
// the same ones.
const SVG = "http://www.w3.org/2000/svg";
const words = text => new Set(text.trim().split(/\s+/));
const TAGS = words(`svg g defs symbol use title desc text tspan rect circle ellipse line polyline polygon path image
  clipPath mask pattern marker linearGradient radialGradient stop
  filter feColorMatrix feComponentTransfer feFuncR feFuncG feFuncB feFuncA style`);
const ATTRIBUTES = words(`id href x y width height viewBox preserveAspectRatio overflow opacity display visibility transform transform-origin
  x1 y1 x2 y2 cx cy r rx ry fx fy d points dx dy rotate offset orient refX refY pathLength
  fill fill-opacity fill-rule clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits mask-type filter filterUnits primitiveUnits
  stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit
  vector-effect paint-order shape-rendering image-rendering text-rendering color color-interpolation color-interpolation-filters
  gradientUnits gradientTransform spreadMethod stop-color stop-opacity patternUnits patternContentUnits patternTransform
  marker-start marker-mid marker-end markerUnits markerWidth markerHeight
  font-family font-size font-style font-weight font-stretch font-variant letter-spacing word-spacing textLength lengthAdjust
  text-anchor text-decoration dominant-baseline alignment-baseline baseline-shift writing-mode glyph-orientation-vertical
  in in2 result type values tableValues slope intercept amplitude exponent space`);
const STYLE = /^\s*(?:(?:image-rendering|mix-blend-mode|isolation|scale|transform-origin)\s*:\s*[\w\s.%+-]+(?:;\s*|$))+$/;
// A style sheet only ever brings a font that is in the document.
const FONTS = /@font-face\s*\{[^{}\\]*\}/gi;
const INSIDE = /url\(\s*(["']?)data:(?:font\/|application\/(?:x-)?font)[^)"'\s]*\1\s*\)/gi;

export function safeSvg(markup, prefix) {
  const svg = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
  if (svg.localName !== "svg" || svg.namespaceURI !== SVG) throw new Error("not an SVG");
  for (const node of svg.querySelectorAll("*")) {
    if (node.namespaceURI === SVG && TAGS.has(node.localName)) continue;
    // What a link holds is drawn without it.
    if (node.namespaceURI === SVG && node.localName === "a") node.replaceWith(...node.childNodes);
    else node.remove();
  }
  const localize = value => value.replace(/url\(\s*(["']?)([^)"']*)\1\s*\)/gi, (_, _quote, url) =>
    (url.startsWith("#") ? `url(#${prefix}${url.slice(1)})` : "none"));
  for (const node of [svg, ...svg.querySelectorAll("*")]) {
    if (node.localName === "style") {
      node.textContent = (node.textContent.match(FONTS) ?? []).filter(rule => !/\(/.test(rule.replace(INSIDE, "").replace(/format\(/gi, ""))).join("\n");
    }
    for (const attr of [...node.attributes]) {
      const name = attr.localName;
      const value = attr.value;
      if (attr.namespaceURI === "http://www.w3.org/2000/xmlns/") continue;
      if (name === "style" ? !STYLE.test(value) : !ATTRIBUTES.has(name) || (value.includes("\\") && value.includes("("))) node.removeAttributeNode(attr);
      else if (name === "id") attr.value = prefix + value;
      else if (name === "href") {
        if (value.startsWith("#")) attr.value = `#${prefix}${value.slice(1)}`;
        else if (node.localName !== "image" || !/^data:image\//i.test(value)) node.removeAttributeNode(attr);
      } else if (/url\(/i.test(value)) attr.value = localize(value);
    }
  }
  return document.importNode(svg, true);
}
