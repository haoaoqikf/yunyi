// @vitest-environment jsdom
import type { StructuredSnapshot } from "../src/contracts/workspace";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./render";
import { EvidenceDetails } from "../src/StructuredWorkspace";

afterEach(cleanup);

it("已不在筛选结果的选中行不借用其他 CSV 行的依据", () => {
  const snapshot: StructuredSnapshot = {
    id: 1, version: 2, title: "CSV 工作台", objective: "核对订单", domain: "csv", status: "complete",
    columns: [{key:"c0", label:"订单"}],
    rows: [{key:"line_3", values:{c0:"乙"}, evidence:[{label:"订单.csv", locator:"CSV 第 3 行"}]}],
  };
  const {rerender} = render(<EvidenceDetails snapshot={snapshot} rowKey="line_2" onOpen={vi.fn()} />);
  expect(screen.getByText(/当前结果中没有这条记录/)).toBeTruthy();
  expect(screen.queryByText("CSV 第 3 行")).toBeNull();
  rerender(<EvidenceDetails snapshot={snapshot} onOpen={vi.fn()} />);
  expect(screen.getByText("CSV 第 3 行")).toBeTruthy();
});
