import { describe, expect, it } from "vitest";
import { injectArtifactDesign } from "../src/design-system/artifact";
import { restrictArtifactHtml } from "../src/resource";
describe("HTML design runtime", () => {
  it("uses native tokens and a scoped style, with CSP before every script", () => {
    const source = '<!doctype html><html><head><script>let original=1;</script></head><body><button>Go</button></body></html>';
    const view = restrictArtifactHtml(injectArtifactDesign(source,"dark"));
    expect(view.startsWith("<!doctype html>")).toBe(true);
    expect(view.indexOf("Content-Security-Policy")).toBeLessThan(view.indexOf("<script>"));
    expect(view).toContain("--data-primary: light-dark(");
    expect(view).toContain(".yy-card");
    expect(view).toContain('root.dataset.appearance="dark"');
    expect(view).toContain("event.source!==parent");
    expect(view.indexOf("yunyiDesign")).toBeLessThan(view.indexOf("let original"));
    expect(view).toContain("<button>Go</button>");
    expect(source).not.toContain("yunyiDesign");
  });
  it("supports a headless fragment without changing the original content", () => {
    const view = injectArtifactDesign("<canvas></canvas>","light");
    expect(view).toContain('root.dataset.appearance="light"');
    expect(view.endsWith("<canvas></canvas>")).toBe(true);
  });
});
