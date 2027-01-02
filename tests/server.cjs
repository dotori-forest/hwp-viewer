// Serves dist/site under /hwp-viewer/, the same sub-path as GitHub Pages.
const fs = require("fs");
const http = require("http");
const path = require("path");

const SITE = path.resolve(process.env.SITE_DIR ?? path.join(__dirname, "../dist/site")); // another one to compare with
const BASE = "/hwp-viewer/";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".wasm": "application/wasm", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

// Browsers refuse some low ports (ERR_UNSAFE_PORT, e.g. 5061), and Windows can hand
// those out for port 0, so a free one is picked from a range without any.
const randomPort = () => 20000 + Math.floor(Math.random() * 20000);

async function serve(fixedPort) {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    const file = path.join(SITE, decodeURIComponent(pathname.slice(BASE.length)) || "index.html");
    if (!pathname.startsWith(BASE) || !file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  const listen = port => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  for (let tries = 0; ; tries++) {
    try {
      await listen(fixedPort ?? randomPort());
      break;
    } catch (error) {
      if (fixedPort || tries === 20) throw error;
    }
  }
  return { url: `http://localhost:${server.address().port}${BASE}`, close: () => { server.closeAllConnections(); server.close(); } };
}

// The original look comes first; large letters are one tap away.
async function readLarge(page) {
  await page.waitForSelector("#readingBtn:not([hidden])", { timeout: 60000 });
  await page.waitForFunction(() => document.getElementById("busy").hidden);
  await page.click("#readingBtn");
  await page.waitForFunction(() => document.getElementById("busy").hidden);
}

module.exports = { serve, readLarge };
if (require.main === module) serve(4173).then(({ url }) => console.log(url));
