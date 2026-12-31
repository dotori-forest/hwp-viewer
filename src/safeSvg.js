// Page SVGs are built from an untrusted document: drop anything that can run or
// load from elsewhere, and prefix ids because every page reuses the same ones.
export function safeSvg(markup, prefix) {
  const svg = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
  if (svg.localName !== "svg") throw new Error("not an SVG");
  for (const node of svg.querySelectorAll("script, foreignObject, iframe, object, embed, animate, set, a")) {
    if (node.localName === "a") node.replaceWith(...node.childNodes);
    else node.remove();
  }
  const localize = value => value.replace(/url\(\s*(["']?)([^)"']*)\1\s*\)/gi, (_, _quote, url) => {
    if (url.startsWith("#")) return `url(#${prefix}${url.slice(1)})`;
    return url.startsWith("data:") ? `url("${url}")` : "none";
  });
  for (const node of [svg, ...svg.querySelectorAll("*")]) {
    if (node.localName === "style") node.textContent = localize(node.textContent.replace(/@import[^;]*;?/gi, ""));
    for (const attr of [...node.attributes]) {
      const key = attr.localName.toLowerCase();
      const value = attr.value;
      if (key.startsWith("on")) node.removeAttributeNode(attr);
      else if (key === "id") attr.value = prefix + value;
      else if (key === "href" || key === "src") {
        if (value.startsWith("#")) attr.value = `#${prefix}${value.slice(1)}`;
        else if (!/^data:image\//i.test(value)) node.removeAttributeNode(attr);
      } else if (/url\(/i.test(value)) attr.value = localize(value);
    }
  }
  return document.importNode(svg, true);
}
