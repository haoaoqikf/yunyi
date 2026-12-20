// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./render";
import { call } from "../src/client";
import App from "../src/App";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn().mockResolvedValue(null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("../src/client", async original => ({
  ...(await original<typeof import("../src/client")>()), call: vi.fn(),
}));
vi.stubGlobal("ResizeObserver", class {observe() {} disconnect() {}});
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

it("普通提交报告实际主内容尺寸，问题文本原样传输", async () => {
  vi.mocked(call).mockImplementation(async method => {
    if (method === "status") return {ready:true};
    if (method === "timeline") return {messages:[],items:[],memories:[],tasks:[]};
    if (method === "settings") return {providers:[],default:null};
    if (method === "chat.send") return {id:21};
    return {};
  });
  const {container} = render(<App/>);
  const editor = await screen.findByRole("textbox",{name:"消息"});
  const lane = container.querySelector(".scene-base")!;
  Object.defineProperties(lane,{clientWidth:{value:876},clientHeight:{value:512}});
  fireEvent.change(editor,{target:{value:"比较三组数据"}});
  fireEvent.click(screen.getByRole("button",{name:/^发送$/}));
  await waitFor(() => expect(vi.mocked(call).mock.calls.find(([method])=>method==="chat.send")?.[1])
    .toEqual(expect.objectContaining({text:"比较三组数据",viewport:{width:876,height:512}})));
});
