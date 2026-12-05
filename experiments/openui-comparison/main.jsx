import React, { lazy, Suspense, useLayoutEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { TrendComparison } from "../../apps/desktop/src/design-system/charts/TrendComparison";
import { Slider } from "../../apps/desktop/src/design-system/components/Slider";
import { Button } from "../../apps/desktop/src/design-system/components/Button";
import { Icon } from "../../apps/desktop/src/design-system/icons/Icon";
import { SortableTable } from "../../apps/desktop/src/Table";
import "../../apps/desktop/src/style.css";
import "./comparison.css";
import { amount, INITIAL, MAX, MIN, MODES, modeNames, PRIMARY, scenario, SECONDARY, TABLE_COLUMNS, UNIT } from "./scenario.mjs";

const Vendor = lazy(() => import("./Vendor.jsx"));
const key = "yunyi:openui-comparison:v1";

function initialState() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "{}");
    const years = Number.isInteger(saved.years) && saved.years >= MIN && saved.years <= MAX ? saved.years : INITIAL;
    return {
      years,
      selected: Number.isInteger(saved.selected) && saved.selected >= 0 && saved.selected <= years ? saved.selected : years,
      mode: MODES.includes(saved.mode) ? saved.mode : "themed",
      appearance: saved.appearance === "dark" ? "dark" : "light",
    };
  } catch { return { years: INITIAL, selected: INITIAL, mode: "themed", appearance: "light" }; }
}

function Current({ data, changeYears, select }) {
  return <>
    <TrendComparison samples={data.samples} half={data.half} unit={UNIT}
      primary={PRIMARY} secondary={SECONDARY} title="期末资产变化" onPick={select} />
    <div className="sample-control">
      <label htmlFor="sample-native-years">投资年限 <b>{data.years} 年</b></label>
      <Slider id="sample-native-years" aria-label="投资年限" min={MIN} max={MAX} step={1}
        value={data.years} onChange={event => changeYears(Number(event.currentTarget.value))} />
    </div>
    <SortableTable label="关键年份" columns={TABLE_COLUMNS} rows={data.rows}
      onSelect={row => select(Number(row[0].split("年")[0].trim()))} />
  </>;
}

function Comparison() {
  const [state, setState] = useState(initialState);
  const { years, selected, mode, appearance } = state;
  const data = useMemo(() => scenario(years), [years]);
  const row = data.samples[selected];
  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { /* 控件仍可用。 */ }
  }, [appearance, state]);
  const changeYears = next => {
    if (!Number.isInteger(next) || next < MIN || next > MAX) return;
    setState(previous => ({
      ...previous, years: next, selected: previous.selected === previous.years ? next : Math.min(previous.selected, next),
    }));
  };
  const select = year => {
    if (Number.isInteger(year) && year >= 0 && year <= years) setState(previous => ({ ...previous, selected: year }));
  };
  return <div className="sample">
    <header className="sample-toolbar">
      <span className="sample-brand"><Icon name="cloud" size="brand" /> 云仪 <span>组件对照</span></span>
      <Button variant="quiet" onClick={() => setState(prev => ({ ...prev, appearance: prev.appearance === "dark" ? "light" : "dark" }))}>
        {appearance === "light" ? "切换深色" : "切换浅色"}
      </Button>
    </header>
    <main className="sample-lane">
      <nav className="sample-switch" aria-label="对照版本">
        {MODES.map(view => <Button key={view} variant="quiet" aria-pressed={view === mode}
          onClick={() => setState(prev => ({ ...prev, mode: view }))}>{modeNames[view]}</Button>)}
      </nav>
      <article aria-label={modeNames[mode]} data-view={mode} className="sample-answer">
        <p className="sample-question">同样投入 10 万元，年化 5% 和 7%，{years} 年后差多少？</p>
        <h1>复利怎样拉开差距</h1>
        <p className="sample-intro">本金相同，不追加投入。拖动年限看差额，或点击图与表查看某一年。</p>
        <div className="sample-figure">
          {mode === "yunyi" ? <Current data={data} changeYears={changeYears} select={select} /> :
            <Suspense fallback={<p role="status">正在加载 OpenUI 组件…</p>}>
              <Vendor appearance={appearance} themed={mode === "themed"} data={data} changeYears={changeYears} select={select} />
            </Suspense>}
        </div>
        <p className="sample-selection" aria-live="polite" data-selected={selected}>
          第 {row.year} 年 · 7% 方案 {amount(row.primary)} {UNIT} · 5% 方案 {amount(row.secondary)} {UNIT}
        </p>
        <p className="sample-footnote">按固定假设计算，不计税费；数据只用于 UI 对照。</p>
      </article>
    </main>
  </div>;
}

createRoot(document.getElementById("root")).render(<Comparison />);
