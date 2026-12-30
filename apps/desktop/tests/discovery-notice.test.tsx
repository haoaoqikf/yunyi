// @vitest-environment jsdom
import type { DiscoveryItem } from "../src/contracts/conversation";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DiscoveryNotice } from "../src/DiscoveryNotice";
import { DISCOVERY_NOTICE_MS, useDiscoveryNotice } from "../src/useDiscoveryNotice";

const item = (id: string): DiscoveryItem => ({id, kind: "change", title: id, reason: "有新资料", draft: "深入研究"});
const one = item("研究资料一"), two = item("研究资料二");

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("确认或切走时不消费新条目，窗口回来才展示当前批次", () => {
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const { result, rerender } = renderHook(({allowed}) => useDiscoveryNotice([one, two], allowed, false),
    { initialProps: { allowed: false } });
  rerender({allowed: true});
  expect(result.current.items).toEqual([]);
  rerender({allowed: false});
  focused.mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("focus")));
  expect(result.current.items).toEqual([]);
  rerender({allowed: true});
  expect(result.current.items.map(x => x.id)).toEqual([one.id, two.id]);
});

it("关闭只记住呈现过的 ID，重新加载、排序和删减都不重复，新内容仍可展示", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const first = renderHook(() => useDiscoveryNotice([one, two], true, false));
  expect(first.result.current.items).toHaveLength(2);
  act(() => first.result.current.close());
  expect(first.result.current.items).toEqual([]);
  first.unmount();
  const second = renderHook(({items}) => useDiscoveryNotice(items, true, false), {initialProps: {items: [two, one]}});
  expect(second.result.current.items).toEqual([]);
  second.rerender({items: [two]});
  expect(second.result.current.items).toEqual([]);
  const three = item("研究资料三");
  second.rerender({items: [two, three]});
  expect(second.result.current.items).toEqual([three]);
});

it("已经直接查看列表的批次，返回原内容后不再浮出", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const {result, rerender} = renderHook(({reviewing}) => useDiscoveryNotice([one], !reviewing, reviewing),
    {initialProps: {reviewing: true}});
  expect(result.current.items).toEqual([]);
  rerender({reviewing: false});
  expect(result.current.items).toEqual([]);
});

it("小卡十秒收起，鼠标停留或键盘聚焦时不抢走操作", () => {
  vi.useFakeTimers();
  const dismiss = vi.fn(), open = vi.fn();
  render(<DiscoveryNotice items={[one]} count={2} onClose={dismiss} onOpen={open} />);
  const card = screen.getByRole("region", {name: "新发现"});
  expect(screen.queryByRole("dialog")).toBeNull();
  const review = screen.getByRole("button", {name: "查看 2 条发现"});
  fireEvent.mouseEnter(card);
  act(() => vi.advanceTimersByTime(DISCOVERY_NOTICE_MS));
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.mouseLeave(card);
  act(() => review.focus());
  act(() => vi.advanceTimersByTime(DISCOVERY_NOTICE_MS));
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.click(review);
  expect(open).toHaveBeenCalledOnce();
  act(() => review.blur());
  act(() => vi.advanceTimersByTime(DISCOVERY_NOTICE_MS - 1));
  expect(dismiss).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(dismiss).toHaveBeenCalledOnce();
});

it("切到其他应用时隐藏提示，回来继续展示尚未关闭的推荐", () => {
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const {result} = renderHook(() => useDiscoveryNotice([one], true, false));
  expect(result.current.items).toEqual([one]);
  focused.mockReturnValue(false);
  act(() => window.dispatchEvent(new Event("blur")));
  expect(result.current.items).toEqual([]);
  focused.mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("focus")));
  expect(result.current.items).toEqual([one]);
  act(() => result.current.close());
  focused.mockReturnValue(false);
  act(() => window.dispatchEvent(new Event("blur")));
  focused.mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("focus")));
  expect(result.current.items).toEqual([]);
});
