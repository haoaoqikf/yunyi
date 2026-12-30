import type { ResourceReference } from "./contracts/resource";
import { describe, expect, it } from "vitest";
import { standaloneWebArtifact, uniqueResourceLinks } from "./Resources";

const web: ResourceReference = { id:"1747bf32-f700-4086-a408-a5f683fc6fa0", version:1, kind:"web", name:"复利效应.html" };
const link = `[复利效应.html](resource:${web.id}/1)`;
describe("交互网页作品", () => {
  it("识别独立链接或独立附件，只去掉重复的作品入口", () => {
    expect(standaloneWebArtifact([web],link)).toBe(web);
    expect(standaloneWebArtifact([web],"调节年化收益率，观察长期效果。")).toBe(web);
    const body = `可调节收益率。\n\n${link}\n\n[参考资料](https://example.com/)`;
    expect(standaloneWebArtifact([web],body)).toBe(web);
    expect(uniqueResourceLinks(body,new Set([web.id+"/1"]))).toContain("[参考资料](https://example.com/)");
  });
  it("保留句中的引用，不把多个网页或可内嵌网页误认成单一交付", () => {
    expect(standaloneWebArtifact([web],`原理可以在${link}里查看。`)).toBeUndefined();
    expect(standaloneWebArtifact([web,{...web,id:"another"}],link)).toBeUndefined();
    expect(standaloneWebArtifact([{...web,inline_visual:true}],link)).toBeUndefined();
  });
});
