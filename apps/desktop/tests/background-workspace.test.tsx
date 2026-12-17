// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceBackground } from "../src/WorkspaceBackground";
import { type BackgroundTask } from "../src/client";
import { render } from "./render";

afterEach(cleanup);

it("显示错过的计划与下次时间，不把错过当成任务运行", () => {
  const task: BackgroundTask = {
    id: "daily", name: "每日简报", source: null, due: "2026-12-16T01:00:00Z",
    state: "启用", revision: 1, blocked: false, last_missed: "2026-12-15T01:00:00Z",
    schedule: { kind: "daily", time: "09:00", zone: "Asia/Shanghai" }, delivery: "notification",
  };
  render(<WorkspaceBackground online tasks={[task]} canEdit onEdit={vi.fn()} onReply={vi.fn()}
    onReconnect={vi.fn()} onRefresh={async () => {}} />);
  const card = within(screen.getByRole("article", { name: "每日简报" }));
  expect(card.getByText(/最近错过：.+ · 超过补跑时限，未执行/)).toBeTruthy();
  expect(card.getByText(/下次：.+ · 上次：未运行/)).toBeTruthy();
  expect(card.getByRole("button", { name: "立即运行" })).toBeTruthy();
});
