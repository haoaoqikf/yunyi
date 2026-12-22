import { expect, it } from "vitest";
import { restrictArtifactHtml, injectViewParams } from "../src/resource";

it("prefixes a restrictive CSP before all model-authored markup",()=>{
  const html='<!doctype html><script>fetch("https://example.invalid")</script><main>样例</main>';
  const secured=restrictArtifactHtml(injectViewParams(html,{},true));
  expect(secured.startsWith("<!doctype html><meta")).toBe(true);
  expect(secured.indexOf("connect-src 'none'")).toBeLessThan(secured.indexOf("<script>"));
  expect(secured).toContain("frame-src 'none'");
  expect(secured).toContain("form-action 'none'");
  expect(secured).not.toContain("script-src *");
});
