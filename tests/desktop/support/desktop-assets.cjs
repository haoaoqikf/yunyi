const fs = require("node:fs");
const path = require("node:path");
const dist = path.join(__dirname, "../../..", "apps", "desktop", "dist");
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

function check(ok, message) {
  if (!ok) throw new Error(message);
  console.log(`PASS ${message}`);
}

function serve(route) {
  const url = new URL(route.request().url());
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    return route.fulfill({ status: 400, body: "invalid path" });
  }
  if (rel.endsWith("/") || rel === "") rel += "index.html";
  const file = path.join(dist, rel);
  if (!file.startsWith(dist + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    return route.fulfill({ status: 404, body: "not found" });
  }
  return route.fulfill({
    status: 200,
    contentType: types[path.extname(file)] || "application/octet-stream",
    body: fs.readFileSync(file),
  });
}

module.exports = { dist, serve, check };
