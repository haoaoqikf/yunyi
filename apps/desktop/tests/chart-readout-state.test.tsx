// @vitest-environment jsdom
import type { Panel } from "../src/contracts/panel";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { preparePanelChange, PanelRuntimeProvider, useChartReadout, usePanel } from "../src/panel/runtime";
import { render } from "./render";

afterEach(cleanup);

const panel: Panel = {
  type: "panel", title:"离线柱图", state:[
    {name:"count",kind:"number",label:"数值",default:10,min:0,max:40,step:1},
  ], computed:[], layout:{type:"text",text:"状态测试"},
};

function ChartReadout({path}: {path:string}) {
  const [open, setOpen] = useChartReadout(path);
  const {interaction, values} = usePanel();
  return <div>
    <button aria-pressed={open} onClick={() => setOpen(value => !value)}>{`查看数据 ${path}`}</button>
    {open && <output aria-label={`原始数值 ${path}`}>{`${values.count}，版本 ${interaction.id}`}</output>}
  </div>;
}
function reply(storageKey: string) {
  return <PanelRuntimeProvider panel={panel} storageKey={storageKey}>
    <ChartReadout path="0"/><ChartReadout path="1"/>
  </PanelRuntimeProvider>;
}

it("返回同一答复保留图表明细，不改参数版本、不带到另一图和另一答复", () => {
  const first = render(reply("reply-readout-1"));
  const readout = (path: string) => screen.getByRole("button",{name:`查看数据 ${path}`});
  const pending = preparePanelChange("reply-readout-1","count")!;
  fireEvent.click(readout("0"));
  expect(screen.getByLabelText("原始数值 0").textContent).toBe("10，版本 0");
  expect(readout("1").getAttribute("aria-pressed")).toBe("false");
  act(() => { expect(pending.apply(20)).toBe(true); });
  first.unmount();

  const other = render(reply("reply-readout-2"));
  expect(readout("0").getAttribute("aria-pressed")).toBe("false");
  other.unmount();

  const restored = render(reply("reply-readout-1"));
  expect(readout("0").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByLabelText("原始数值 0").textContent).toBe("20，版本 0");
  expect(readout("1").getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(readout("0"));
  restored.unmount();

  render(reply("reply-readout-1"));
  expect(readout("0").getAttribute("aria-pressed")).toBe("false");
});
