// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {MessageCopy} from "../src/ClipboardActions";
import {writeClipboard} from "../src/clipboard";
import type {ReactNode} from "react";

vi.mock("../src/clipboard", () => ({writeClipboard:vi.fn(async () => {})}));
vi.mock("../src/design-system/components/ActionMenu", () => ({
  ActionMenu: ({actions}:{actions: {label:string;run:()=>void}[]}) =>
    <button onClick={actions[0].run}>{actions[0].label}</button>,
}));
const mock = vi.mocked(writeClipboard);
afterEach(() => {cleanup();vi.clearAllMocks();});
function setup(body:ReactNode) {
  render(<article data-author="assistant"><div data-message-copy-body>{body}</div><MessageCopy author="assistant"/></article>);
  return () => fireEvent.click(screen.getByRole("button",{name:"复制全文"}));
}
it("复制全文保留倒序和自定义条目编号，并略过隐藏条目", async () => {
  setup(<ol reversed start={8}><li>甲</li><li hidden>隐藏</li><li value={4}>乙</li><li>丙</li></ol>)();
  await waitFor(() => expect(mock).toHaveBeenCalledWith("8. 甲\n4. 乙\n3. 丙"));
});
it("复制术语说明时保留术语与解释的段落边界", async () => {
  setup(<dl><dt>期限</dt><dd>三个月</dd><dt>单位</dt><dd>元</dd></dl>)();
  await waitFor(() => expect(mock).toHaveBeenCalledWith("期限\n\n三个月\n\n单位\n\n元"));
});
it("旧的剪贴板错误晚到时不覆盖第二次复制成功反馈", async () => {
  let reject!: (reason?:unknown)=>void;
  mock.mockImplementationOnce(() => new Promise((_,fail) => { reject=fail; }));
  const copy = setup(<p>分析结果</p>);
  copy();
  copy();
  await screen.findByText("已复制");
  await act(async () => reject(Error("较早操作出现故障")));
  expect(screen.getByRole("status").textContent).toBe("已复制");
});
