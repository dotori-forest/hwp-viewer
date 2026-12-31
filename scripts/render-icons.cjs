// Renders scripts/icon.html to icons/mark.png and the square app icons.
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");

(async () => {
  const icons = path.join(__dirname, "..", "icons");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
  await page.goto(pathToFileURL(path.join(__dirname, "icon.html")).href);
  const mark = page.locator("#mark");
  await mark.screenshot({ path: path.join(icons, "mark.png"), omitBackground: true });
  for (const size of [32, 180, 512]) {
    await page.evaluate(px => {
      document.body.style.cssText = `width:${px}px;height:${px}px;display:grid;place-items:center;background:#fff`;
      const svg = document.getElementById("mark");
      svg.setAttribute("height", px * 0.54); // the width follows from the viewBox
      svg.setAttribute("width", px * 0.54 * svg.viewBox.baseVal.width / 100);
    }, size);
    await page.screenshot({ path: path.join(icons, `icon${size}.png`), clip: { x: 0, y: 0, width: size, height: size } });
  }
  await browser.close();
})();
