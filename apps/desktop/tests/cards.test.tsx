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
it("改变时间和加速度时，在统一标尺上显示转向和带符号的速度", () => {
  render(<ReplyCard part={{ type: "linear_motion", title: "掉头的小车",
    initial_velocity: 4, acceleration: -2, duration: 4 }} />);
  const time = screen.getByRole("slider", { name: "观察时间" });
  const readings = screen.getByLabelText("运动读数");
  const car = () => screen.getByRole("img", { name: /小车位于/ });
  const start = car().style.left;
  fireEvent.change(time, { target: { value: "2" } });
  expect(readings.textContent).toBe("位移 4 m 速度 0 m/s");
  expect(parseFloat(car().style.left)).toBeGreaterThan(parseFloat(start));
  fireEvent.change(time, { target: { value: "4" } });
  expect(car().style.left).toBe(start);
  expect(readings.textContent).toBe("位移 0 m 速度 -4 m/s");
  fireEvent.change(screen.getByLabelText(/加速度倍率/), { target: { value: "2" } });
  expect(readings.textContent).toBe("位移 -16 m 速度 -12 m/s");
  expect(car().style.left).toBe("0%");
});

it("静止小车在观察期内保持原位", () => {
  render(<ReplyCard part={{ type: "linear_motion", title: "静止的小车",
    initial_velocity: 0, acceleration: 0, duration: 0.01 }} />);
  fireEvent.change(screen.getByRole("slider"), { target: { value: "0.01" } });
  expect(screen.getByRole("img", { name: "小车位于 0 米" }).style.left).toBe("50%");
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 0 m 速度 0 m/s");
});

it.each([6, 3600])("任意时长 %s 都可精确观察2秒，并拒绝无效时间", (duration) => {
  render(<ReplyCard part={{ type: "linear_motion", title: "精确时间", initial_velocity: 4, acceleration: -2, duration }} />);
  const input = screen.getByRole("spinbutton");
  fireEvent.change(input, { target: { value: "2" } });
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 4 m 速度 0 m/s");
  expect((screen.getByRole("slider") as HTMLInputElement).value).toBe("2");
  for (const value of ["", "-1", String(duration + 1)]) {
    fireEvent.change(input, { target: { value } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("运动读数").textContent).toBe("位移 4 m 速度 0 m/s");
    fireEvent.blur(input);
    expect((input as HTMLInputElement).value).toBe("2");
  }
});

it("十进制转向和回原点不出现浮点残差，真实微量仍保留", () => {
  const view = render(<ReplyCard part={{ type: "linear_motion", title: "小数", initial_velocity: 0.3, acceleration: -0.1, duration: 6 }} />);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "3" } });
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 0.45 m 速度 0 m/s");
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "6" } });
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 0 m 速度 -0.3 m/s");
  view.unmount();
  render(<ReplyCard part={{ type: "linear_motion", title: "微量", initial_velocity: 1e-18, acceleration: 0, duration: 1 }} />);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
  expect(screen.getByLabelText("运动读数").textContent).toBe("位移 1e-18 m 速度 1e-18 m/s");
});

it.each([
  { v: -4, a: 2, duration: 4, time: 2, factor: 1, expected: "位移 -4 m 速度 0 m/s" },
  { v: 3, a: 0, duration: 4, time: 2, factor: 2, expected: "位移 6 m 速度 3 m/s" },
  { v: 0, a: 2, duration: 4, time: 2, factor: 0.5, expected: "位移 2 m 速度 2 m/s" },
  { v: 1000, a: 1000, duration: 3600, time: 3600, factor: 2, expected: "位移 12963600000 m 速度 7201000 m/s" },
])("带符号运动和倍率边界 $expected，重开恢复原题", ({ v, a, duration, time, factor, expected }) => {
  const part = { type: "linear_motion" as const, title: "边界", initial_velocity: v, acceleration: a, duration };
  const view = render(<ReplyCard part={part} />);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: String(time) } });
  fireEvent.change(screen.getByLabelText("加速度倍率"), { target: { value: String(factor) } });
  expect(screen.getByLabelText("运动读数").textContent).toBe(expected);
  const left = parseFloat(screen.getByRole("img").style.left);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left).toBeLessThanOrEqual(100);
  view.unmount();
  render(<ReplyCard part={{ ...part }} />);
  expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("0");
  expect((screen.getByLabelText("加速度倍率") as HTMLSelectElement).value).toBe("1");
  expect(screen.getByLabelText("运动读数").textContent).toBe(`位移 0 m 速度 ${v} m/s`);
});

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
