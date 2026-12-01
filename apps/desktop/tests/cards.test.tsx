// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReplyCard } from "../src/ReplyCard";

afterEach(cleanup);
it("步骤可使用原生折叠控件逐项展开", () => {
  render(
    <ReplyCard
      part={{
        type: "steps",
        title: "准备",
        items: [{ label: "查目录", detail: "先找目标章节" }],
      }}
    />,
  );
  const summary = screen.getByText("查目录");
  fireEvent.click(summary);
  expect(summary.closest("details")?.open).toBe(true);
  expect(screen.getByText("先找目标章节")).toBeTruthy();
});
it("比较表按所选列数值排序，再次点击反转", () => {
  render(
    <ReplyCard
      part={{
        type: "comparison",
        title: "耗时",
        columns: ["任务", "分钟"],
        rows: [
          ["读书", "10"],
          ["记录", "2"],
        ],
      }}
    />,
  );
  const table = screen.getByRole("table", { name: "耗时" });
  const sort = within(table).getByRole("button", { name: "分钟" });
  const firstRow = () => within(table).getAllByRole("row")[1].textContent;
  expect(firstRow()).toBe("读书10");
  fireEvent.click(sort);
  expect(firstRow()).toBe("记录2");
  fireEvent.click(sort);
  expect(firstRow()).toBe("读书10");
});
