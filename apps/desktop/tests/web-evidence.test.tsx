// @vitest-environment jsdom
import type { ChatMessage } from "../src/contracts/conversation";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./render";
import { ReplyStream } from "../src/StreamingReply";
import { MessageContent } from "../src/reply/MessageContent";

afterEach(cleanup);

const reply: ChatMessage = {
  id: 2, role: "云仪", status: "完成", item: null, created: "", reply_to: 1,
  body: "部分网页未读到可核对的正文；仅已读取的来源可作为证据。\n\n可读结论。",
  detail: {web_evidence: {verified: 1, unavailable: 3, reasons: {timeout: 1, dns: 1, denied: 1}}},
};
const props = {stream: new ReplyStream(), onGrow: vi.fn(), onOpen: vi.fn(), visible: true};

it("shows the aggregate below the real reply and opens reason counts only on demand", () => {
  render(<MessageContent {...props} message={reply} />);
  const control = screen.getByRole("button", {name: "核实 1 个来源，另 3 个网页未读到"});
  expect(control.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText("可读结论。").compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/部分网页未读到可核对/)).toBeNull();
  expect(screen.queryByRole("list", {name: "未读到的原因"})).toBeNull();
  fireEvent.click(control);
  expect(control.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("list", {name: "未读到的原因"}).textContent).toBe("域名解析失败：1 个读取超时：1 个站点拒绝访问：1 个");
});

it("does not add a status to an ordinary complete reply", () => {
  render(<MessageContent {...props} message={{...reply, body: "普通回答。", detail: {}}} />);
  expect(screen.queryByRole("button", {name: /个网页未读到/})).toBeNull();
});

it("区分无法提取正文和主动结束的读取，单独说明全无可核验证据", () => {
  render(<MessageContent {...props} message={{...reply,detail:{web_evidence:{
    verified:0,unavailable:2,reasons:{deferred:1,"unsupported-content":1},
  }}}} />);
  fireEvent.click(screen.getByRole("button",{name:"未核实到来源，2 个网页未读到"}));
  const reasons = screen.getByRole("list",{name:"未读到的原因"});
  expect(reasons.textContent).toContain("网页没有可读取的正文：1 个");
  expect(reasons.textContent).toContain("本轮未继续读取：1 个");
});
