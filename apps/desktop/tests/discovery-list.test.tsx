// @vitest-environment jsdom
import type { DiscoveryItem } from "../src/contracts/conversation";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Discovery, DiscoveryDetail } from "../src/Discovery";

const first: DiscoveryItem = {id:"a",kind:"change",title:"资料一",reason:"更新",draft:"查资料一"};
const second: DiscoveryItem = {id:"b",kind:"change",title:"资料二",reason:"更新",draft:"查资料二"};
const noop = () => {};
afterEach(cleanup);

it("等待忽略结果时保留操作点，条目消失后可从下一条继续", () => {
  const onDismiss = vi.fn();
  const list = (items: DiscoveryItem[]) => <Discovery items={items} draftBlocked={false} busy={false}
    onChoose={noop} onInspect={noop} onDismiss={onDismiss} />;
  const {rerender} = render(list([first, second]));
  const ignore = screen.getByRole("button",{name:"忽略：资料一"});
  act(() => ignore.focus());
  fireEvent.click(ignore);
  expect(onDismiss).toHaveBeenCalledWith("a");
  expect(document.activeElement).toBe(ignore);
  rerender(list([second]));
  expect(document.activeElement).toBe(screen.getByRole("button",{name:"查看发现：资料二"}));
});

it("详情保留来源日期，没有有效日期时不添加一个日期", () => {
  const source = {label:"原文",url:"https://example.org/source",time:"2026-11-10T10:00:00Z"};
  const detail = (time: string) => <DiscoveryDetail item={{...first,source:{...source,time}}} draftBlocked={false} busy={false}
    onChoose={noop} onSource={noop} />;
  const {container,rerender} = render(detail(source.time));
  expect(container.querySelector("time")?.getAttribute("datetime")).toBe(source.time);
  rerender(detail("日期未知"));
  expect(container.querySelector("time")).toBeNull();
});

it("列表和详情选择传递同一发现身份，忙碌或有草稿时不触发", () => {
  const onChoose = vi.fn();
  const {rerender} = render(<Discovery items={[first, second]} draftBlocked={false} busy={false}
    onChoose={onChoose} onInspect={noop} onDismiss={noop} />);
  fireEvent.click(screen.getByRole("button", {name:"深入研究：资料二"}));
  expect(onChoose).toHaveBeenCalledWith(second);
  rerender(<DiscoveryDetail item={second} draftBlocked={false} busy={true} onChoose={onChoose} onSource={noop} />);
  expect((screen.getByRole("button", {name:"深入研究"}) as HTMLButtonElement).disabled).toBe(true);
  rerender(<DiscoveryDetail item={second} draftBlocked={false} busy={false} onChoose={onChoose} onSource={noop} />);
  fireEvent.click(screen.getByRole("button", {name:"深入研究"}));
  expect(onChoose).toHaveBeenCalledTimes(2);
  expect(onChoose).toHaveBeenLastCalledWith(second);
});
