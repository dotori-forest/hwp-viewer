// Lucide icons (lucide-static 1.75.0, ISC). Paths are copied unmodified; see vendor/lucide/LICENSE.
const ICONS = {
  "minus": "<path d=\"M5 12h14\" />",
  "plus": "<path d=\"M5 12h14\" /> <path d=\"M12 5v14\" />",
  "upload": "<path d=\"M12 3v12\" /> <path d=\"m17 8-5-5-5 5\" /> <path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" />",
  "x": "<path d=\"M18 6 6 18\" /> <path d=\"m6 6 12 12\" />",
  "clipboard-paste": "<path d=\"M11 14h10\" /> <path d=\"M16 4h2a2 2 0 0 1 2 2v1.344\" /> <path d=\"m17 18 4-4-4-4\" /> <path d=\"M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 1.793-1.113\" /> <rect x=\"8\" y=\"2\" width=\"8\" height=\"4\" rx=\"1\" />"
};

export function iconSvg(name) {
  return `<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-lucide="${name}">${ICONS[name]}</svg>`;
}

// Replaces <span data-icon="name"></span> placeholders with inline SVG.
export function applyIcons(root = document) {
  for (const el of root.querySelectorAll("[data-icon]")) {
    const extra = [...el.classList].join(" ");
    el.outerHTML = iconSvg(el.dataset.icon).replace('class="icon"', `class="icon${extra ? " " + extra : ""}"`);
  }
}
