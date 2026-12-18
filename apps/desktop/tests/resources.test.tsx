// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { call, type ChatMessage, type ResourceReference } from "../src/client";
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
