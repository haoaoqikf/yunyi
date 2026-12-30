const assert = require("node:assert/strict");
const { test } = require("node:test");
const { serve } = require("./desktop-assets.cjs");

function request(path) {
  return serve({
    request: () => ({ url: () => "http://tauri.localhost" + path }),
    fulfill: async response => response,
  });
}

test("桌面预览提供同一构建的页面和脚本", async () => {
  const page = await request("/?from=preview");
  assert.equal(page.status, 200);
  assert.match(page.contentType, /^text\/html/);
  const src = page.body.toString().match(/<script[^>]+src="([^"]+\.js)"/)?.[1];
  assert.ok(src);
  const script = await request(new URL(src, "http://tauri.localhost").pathname);
  assert.equal(script.status, 200);
  assert.match(script.contentType, /javascript/);
});

test("桌面预览拒绝非法转义、缺失文件和指向构建目录外的路径", async () => {
  assert.equal((await request("/%ZZ")).status, 400);
  assert.equal((await request("/missing-file.js")).status, 404);
  assert.equal((await request("/..%2Fpackage.json")).status, 404);
});
