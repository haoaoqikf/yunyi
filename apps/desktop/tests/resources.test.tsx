// @vitest-environment jsdom
import type { ChatMessage } from "../src/contracts/conversation";
import type { ResourceReference } from "../src/contracts/resource";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { call } from "../src/client";
import { ResourceContent } from "../src/ResourcePanel";
import { loadResourceText } from "../src/resource";
import { ActiveResourcePreview, InlineVideo, MessageResources, VisualReply } from "../src/Resources";
import { ReplyStream } from "../src/StreamingReply";
import { MessageContent } from "../src/reply/MessageContent";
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

it("当前回答切换到连续对话时，超出缓存上限的在用图片也只读取一次", async () => {
  mockCall.mockResolvedValue({
    resource: { media_type: "image/png", size: 3 },
    content_base64: "aW1n",
  });
  const images = Array.from({ length: 10 }, (_, index) => resource({ kind: "image", name: `图库 ${index}.png` }));
  const gallery = (key: string) => <MessageResources key={key} resources={images} body="" onOpen={vi.fn()} />;
  const { rerender } = render(gallery("reading"));
  expect(await screen.findAllByRole("img")).toHaveLength(10);
  rerender(gallery("transcript"));
  expect(await screen.findAllByRole("img")).toHaveLength(10);
  expect(mockCall).toHaveBeenCalledTimes(10);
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

it("正文插入图文分节后，同一版本图片只出现一次并仍能打开不同版本", async () => {
  mockCall.mockResolvedValue({
    resource: { media_type: "image/png", size: 3 },
    content_base64: "aW1n",
  });
  const one = resource({kind:"image", name:"原始截图.png"});
  const two = {...one, version:2, name:"更新截图.png"};
  const onOpen = vi.fn();
  const message: ChatMessage = {
    id:10, role:"云仪", status:"完成", created:"2026-12-18 10:00:00", item:null,
    body:`核对资料 ![首次附图](resource:${one.id}/1)\n\n<!-- yunyi-figures: ["复核说明"] -->\n\n再次引用 ![重复附图](resource:${one.id}/1)，随后更新 ![第二版](resource:${two.id}/2)。`,
    detail:{components:[{type:"panel",title:"复核说明",state:[],computed:[],layout:{type:"text",text:"保存观测"}}]},
    resources:[one,two],
  };
  render(<MessageContent message={message} stream={new ReplyStream()} onGrow={()=>{}} visible resources={message.resources} onOpen={onOpen}/>);
  await screen.findByAltText("首次附图");
  const updated = await screen.findByAltText("第二版");
  expect(screen.queryByAltText("重复附图")).toBeNull();
  fireEvent.click(updated.closest("button")!);
  expect(onOpen).toHaveBeenLastCalledWith(two);
});

it("截短的资源不展示，重试才读取完整内容", async () => {
  const ref = resource({ kind: "code", name: "说明.txt" });
  mockCall
    .mockResolvedValueOnce({ resource: { media_type: "text/plain", size: 5 }, content_base64: "YWJj" })
    .mockResolvedValueOnce({ resource: { media_type: "text/plain", size: 5 }, content_base64: "YWJjZGU=" });
  await expect(loadResourceText(ref)).rejects.toThrow("资源内容不完整");
  await expect(loadResourceText(ref)).resolves.toBe("abcde");
});

it("切换图片版本时清除旧缩放和像素，等待新版本", async () => {
  const ref = resource({ kind: "image", name: "第一版.png" });
  mockCall
    .mockResolvedValueOnce({ resource: { media_type: "image/png", size: 3 }, content_base64: "aW1n" })
    .mockImplementationOnce(() => new Promise(() => {}));
  const view = render(<ResourceContent resource={ref} />);
  const image = await screen.findByAltText(ref.name);
  Object.defineProperty(image, "naturalWidth", { value: 100 });
  fireEvent.click(screen.getByRole("button", { name: "放大图片" }));
  expect(screen.getByRole("button", { name: "还原图片大小" })).toBeTruthy();
  view.rerender(<ResourceContent resource={{ ...ref, version: 2, name: "第二版.png" }} />);
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.queryByRole("button", { name: "还原图片大小" })).toBeNull();
  expect(screen.getByText("正在加载图片…")).toBeTruthy();
});

it("图片已读到但无法解码时可以下载原图", async () => {
  const ref = resource({ kind: "image", name: "编码不兼容.png" });
  mockCall.mockResolvedValueOnce({ resource: { media_type: "image/png", size: 3 }, content_base64: "aW1n" });
  render(<ResourceContent resource={ref} />);
  fireEvent.error(await screen.findByAltText(ref.name));
  expect(screen.getByRole("link", { name: "下载原图" }).getAttribute("download")).toBe(ref.name);
  expect(screen.getByRole("status").textContent).toContain("图片无法解码");
});

it("视频或交互演示展开后保持可用于返回聚焦的资源版本锚点", () => {
  const video = resource({ kind: "video", name: "演示.webm" });
  const web = resource({ kind: "web", name: "演示.html" });
  const open = vi.fn();
  for (const [ref, View] of [[video, InlineVideo], [web, VisualReply]] as const) {
    const { unmount } = render(<ActiveResourcePreview.Provider value={ref.id + "/1"}>
      <View resource={ref} onOpen={open} />
    </ActiveResourcePreview.Provider>);
    const trigger = screen.getByRole("button", { name: /已展开/ });
    expect(trigger.getAttribute("data-preview-trigger")).toBe(ref.id + "/1");
    fireEvent.click(trigger);
    expect(open).toHaveBeenLastCalledWith(ref);
    unmount();
  }
});

it("压缩包等二进制附件不转换成乱码，直接提供原件下载", async () => {
  const ref = resource({ kind: "document", name: "报告附件.zip" });
  mockCall.mockResolvedValueOnce({ resource: { media_type: "application/zip", size: 3 }, content_base64: "UEsD" });
  const decode = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok:true, headers:new Headers({"Content-Type":"application/zip"}), text:decode })));
  try {
    render(<ResourceContent resource={ref} />);
    const link = await screen.findByRole("link", { name: "下载原文件" });
    expect(link.getAttribute("download")).toBe(ref.name);
    expect(decode).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("此格式无法在云仪中预览");
  } finally {
    vi.unstubAllGlobals();
  }
});
