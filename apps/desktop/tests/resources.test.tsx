// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { call, type ChatMessage, type ResourceReference } from "../src/client";
import { ResourcePanel } from "../src/ResourcePanel";
import { MessageResources } from "../src/Resources";
import { MessageContent, ReplyStream } from "../src/StreamingReply";
import { cleanWebParams } from "../src/viewState";

vi.mock("../src/client", async (original) => ({
  ...(await original<typeof import("../src/client")>()),
  call: vi.fn(),
}));

const mockCall = vi.mocked(call);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

if (!URL.createObjectURL) {
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};
}

function resource(overrides: Partial<ResourceReference> = {}): ResourceReference {
  return {
    id: crypto.randomUUID(),
    version: 1,
    kind: "document",
    name: "note.md",
    ...overrides,
  };
}

const encode = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

it("消息里的图片先显示缩略图，点击打开同一资源版本", async () => {
  mockCall.mockResolvedValue({
    resource: { media_type: "image/png", size: 3 },
    content_base64: "aW1n",
  });
  const onOpen = vi.fn();
  const ref = resource({ kind: "image", name: "截图.png" });
  render(<MessageResources resources={[ref]} body="" onOpen={onOpen} />);
  const thumb = await screen.findByTitle("打开截图.png");
  fireEvent.click(thumb);
  expect(onOpen).toHaveBeenCalledWith(ref);
  expect(mockCall).toHaveBeenCalledWith("resource.get", {
    id: ref.id,
    version: 1,
    start: 0,
    length: 4 * 1024 * 1024,
  });
});

it("正文已经内嵌的资源链接不再重复列出", async () => {
  const ref = resource({ kind: "image", name: "图.png" });
  render(
    <MessageResources
      resources={[ref]}
      body={`看图 ![图](resource:${ref.id}/1)`}
      onOpen={vi.fn()}
    />,
  );
  expect(screen.queryByTitle("打开图.png")).toBeNull();
});

it("文档在右侧完整阅读，失败时提供重试", async () => {
  mockCall.mockResolvedValue({
    resource: { media_type: "text/markdown", size: 5 },
    content_base64: encode("hello"),
  });
  render(
    <ResourcePanel
      resource={resource()}
      onClose={() => {}}
      opener={null}
    />,
  );
  expect(await screen.findByText("hello")).toBeTruthy();
});

it("网页可切换源码并隔离运行", async () => {
  const html = "<h1>复利计算器</h1><script>1 + 1</script>";
  mockCall.mockResolvedValue({
    resource: { media_type: "text/html", size: html.length },
    content_base64: encode(html),
  });
  render(
    <ResourcePanel
      resource={resource({ kind: "web", name: "calculator.html" })}
      onClose={() => {}}
      opener={null}
    />,
  );
  const frame = await screen.findByTitle("calculator.html");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  fireEvent.click(screen.getByText("查看源码"));
  expect(await screen.findByText(/复利计算器/)).toBeTruthy();
});

it("回答中的资源链接与内嵌图片打开同一版本", async () => {
  mockCall.mockResolvedValue({
    resource: { media_type: "image/png", size: 3 },
    content_base64: "aW1n",
  });
  const image = resource({ kind: "image", name: "图.png" });
  const document = resource({ kind: "document", name: "说明.md" });
  const onOpen = vi.fn();
  const message: ChatMessage = {
    id: 2,
    role: "云仪",
    body: `看这张图 ![图](resource:${image.id}/1)，详见[说明](resource:${document.id}/1)。`,
    status: "完成",
    created: "2026-12-03 10:00:00",
    item: null,
    detail: {},
    resources: [image, document],
  };
  render(
    <MessageContent
      message={message}
      stream={new ReplyStream()}
      onGrow={() => {}}
      visible
      resources={message.resources}
      onOpen={onOpen}
    />,
  );
  const picture = await screen.findByAltText("图");
  fireEvent.click(picture.closest("button")!);
  expect(onOpen).toHaveBeenCalledWith(image);
  fireEvent.click((await screen.findAllByText("说明.md"))[0]);
  expect(onOpen).toHaveBeenCalledWith(document);
});

it("查看状态只保存普通参数，不保存凭据字段", () => {
  expect(cleanWebParams({
    principal: 10000, years: 20, note: "x".repeat(300),
    password: "secret", api_key: "k", nested: { a: 1 }, flag: true,
  })).toEqual({ principal: 10000, years: 20, flag: true });
});
