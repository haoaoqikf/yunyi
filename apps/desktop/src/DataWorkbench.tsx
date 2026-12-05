import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { call } from "./client";
import { CheckField, NumberInput, Select } from "./design-system/components/FormControls";
import { Button } from "./design-system/components/Button";
import { useChartColors } from "./design-system/charts/theme";
import "./data-workbench.css";

const AnnualTrendChart = lazy(() => import("./design-system/charts/AnnualTrendChart"));
export type Country = "CHN" | "JPN" | "KOR";
type Metric = "gdp" | "gni";
export interface WorkbenchSnapshot {
  id: number;
  version: number;
  metric: Metric;
  countries: Country[];
  start: number;
  end: number;
  phase: "loading" | "complete" | "partial" | "failed" | "stopped";
  series: Partial<Record<Country, [number, number][]>>;
  failures: Country[];
}
export type WorkbenchPatch = Partial<Pick<WorkbenchSnapshot, "metric" | "countries" | "start" | "end">>
  & { action?: "set" | "refresh" | "stop" };
export type WorkbenchUpdate = (patch: WorkbenchPatch) => Promise<void>;

const units = "2015 年不变美元";
const metrics = {
  gdp: ["人均国内生产总值", "NY.GDP.PCAP.KD"],
  gni: ["人均国民总收入", "NY.GNP.PCAP.KD"],
} as const;
const names = { CHN: "中国", JPN: "日本", KOR: "韩国" } as const;
const countries: Country[] = ["CHN", "JPN", "KOR"];
const figures = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });

export function WorkbenchFilters({ snapshot, update }: { snapshot: WorkbenchSnapshot; update: WorkbenchUpdate }) {
  const [first, setFirst] = useState(String(snapshot.start));
  const [last, setLast] = useState(String(snapshot.end));
  const [notice, setNotice] = useState("");
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    setFirst(String(snapshot.start)); setLast(String(snapshot.end));
  }, [snapshot.id, snapshot.start, snapshot.end]);
  const submit = async (patch: WorkbenchPatch) => {
    setWaiting(true); setNotice("");
    try { await update(patch); }
    catch (error) { setNotice(error instanceof Error ? error.message : "暂时无法更新筛选。"); }
    finally { setWaiting(false); }
  };
  return <section className="bench-filters" aria-label="数据筛选">
    <h3>数据筛选</h3>
    <fieldset disabled={waiting}>
      <legend>指标</legend>
      <Select tone="canvas" aria-label="指标" value={snapshot.metric} onChange={e => void submit({ metric: e.target.value as Metric })}>
        <option value="gdp">人均 GDP</option>
        <option value="gni">人均国民总收入</option>
      </Select>
    </fieldset>
    <fieldset disabled={waiting}>
      <legend>国家</legend>
      <div className="bench-countries">{countries.map(country => {
        const checked = snapshot.countries.includes(country);
        return <CheckField key={country} checked={checked} disabled={checked && snapshot.countries.length === 1}
          onChange={() => void submit({
            countries: checked ? snapshot.countries.filter(c => c !== country)
              : countries.filter(c => c === country || snapshot.countries.includes(c)),
          })}>{names[country]}</CheckField>;
      })}</div>
    </fieldset>
    <form onSubmit={event => {
      event.preventDefault();
      void submit({ start: Number(first), end: Number(last) });
    }}>
      <fieldset disabled={waiting}>
        <legend>年份</legend>
        <div className="bench-years">
          <NumberInput tone="canvas" aria-label="起始年份" value={first} min={1960} max={Number(last) || new Date().getFullYear()} required onChange={e => setFirst(e.target.value)} />
          <span aria-hidden="true">至</span>
          <NumberInput tone="canvas" aria-label="结束年份" value={last} min={Number(first) || 1960} max={new Date().getFullYear()} required onChange={e => setLast(e.target.value)} />
        </div>
        {(first !== String(snapshot.start) || last !== String(snapshot.end)) &&
          <Button type="submit" variant="quiet">应用年份</Button>}
      </fieldset>
    </form>
    {notice && <p role="alert">{notice}</p>}
  </section>;
}

function useWorkbenchSeries(snapshot: WorkbenchSnapshot) {
  const colors = useChartColors();
  return useMemo(() => snapshot.countries.map(code => {
    const current = new Map(snapshot.series[code] ?? []);
    const index = countries.indexOf(code);
    return { code, name: names[code], color: colors.series[index]!, dash: index === 1,
      points: Array.from({ length: snapshot.end - snapshot.start + 1 }, (_, n) => {
        const year = snapshot.start + n;
        return [year, current.get(year) ?? null] as [number, number | null];
      }),
    };
  }), [snapshot, colors.series]);
}

export function WorkbenchConversationTrend({ snapshot }: { snapshot: WorkbenchSnapshot }) {
  const series = useWorkbenchSeries(snapshot);
  const [year, setYear] = useState<number>();
  return <section className="bench-conversation-trend" aria-label="当前分析趋势"
    data-task-key={`analysis-${snapshot.id}`} data-task-version={snapshot.version}>
    <h3>{snapshot.metric === "gdp" ? "人均 GDP" : metrics[snapshot.metric][0]}</h3>
    <p className="bench-period">{snapshot.start}–{snapshot.end} · {units}</p>
    {series.some(item => item.points.some(([, value]) => value !== null))
      ? <Suspense fallback={<p>正在绘制趋势…</p>}>
        <AnnualTrendChart first={snapshot.start} last={snapshot.end} series={series}
          includeZero onYear={setYear} label={`${metrics[snapshot.metric][0]}趋势`} />
        <ul className="bench-series-key" aria-label="图例">{series.map(item => <li key={item.code}>
          <span aria-hidden="true" style={{ color: item.color }}>{item.dash ? "╌" : "━"}</span> {item.name}
        </li>)}</ul>
        {year !== undefined && year >= snapshot.start && year <= snapshot.end
          && <p className="bench-period">{year} 年 · {series.map(item => {
            const value = item.points.find(([point]) => point === year)?.[1];
            return `${item.name} ${value == null ? "—" : figures.format(value)}`;
          }).join(" · ")}</p>}
      </Suspense> : <p>没有可绘制的数据。</p>}
  </section>;
}

function WorkbenchRows({ snapshot }: { snapshot: WorkbenchSnapshot }) {
  const rows = new Map(snapshot.countries.map(code => [code, new Map(snapshot.series[code] ?? [])]));
  const years = Array.from({ length: snapshot.end - snapshot.start + 1 }, (_, i) => snapshot.end - i);
  return <div className="bench-raw-data" tabIndex={0} role="region" aria-label="原始数据滚动区">
    <table aria-label="原始数据">
      <caption>{metrics[snapshot.metric][0]} · {units}</caption>
      <thead><tr><th scope="col">年份</th>{snapshot.countries.map(code => <th scope="col" key={code}>{names[code]}</th>)}</tr></thead>
      <tbody>{years.map(year => <tr key={year}><th scope="row">{year}</th>
        {snapshot.countries.map(code => {
          const value = rows.get(code)?.get(year);
          return <td key={code}>{value === undefined ? "—" : String(value)}</td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function WorkbenchResults({ snapshot, update, inspectingRows = false, onInspectRows }: {
  snapshot: WorkbenchSnapshot; update: WorkbenchUpdate; inspectingRows?: boolean; onInspectRows?: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterAnchor = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!filterOpen) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !filterAnchor.current?.contains(event.target)) setFilterOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [filterOpen]);
  const [waiting, setWaiting] = useState(false);
  const active = snapshot.countries;
  const series = useWorkbenchSeries(snapshot);
  const title = metrics[snapshot.metric][0];
  const available = Array.from(new Set(series.flatMap(item =>
    item.points.filter(([, value]) => value !== null).map(([year]) => year)))).sort((a, b) => a - b);
  const latest = available.at(-1);
  const pointYear = selectedYear !== null && available.includes(selectedYear) ? selectedYear : latest;
  const started = snapshot.phase === "loading";
  const endOfSource = Math.max(1960, Math.min(new Date().getFullYear() - 1,
    Math.max(snapshot.end, ...active.map(c => snapshot.series[c]?.at(-1)?.[0] ?? 1960))));
  const spans = [10, 20, 40, 0].map(span => ({
    label: span ? `${span} 年` : "全部", first: span ? Math.max(1960, endOfSource - span + 1) : 1960,
  }));
  const comparisons = series.flatMap(item => {
    const n = item.points.find(([year]) => year === pointYear)?.[1];
    return typeof n === "number" ? [{ name: item.name, value: n }] : [];
  }).sort((a,b) => b.value - a.value);
  const high = comparisons[0], low = comparisons.at(-1);
  const gap = high && low && comparisons.length > 1 ? high.value - low.value : undefined;
  const action = async (patch: WorkbenchPatch) => {
    setWaiting(true); setNotice("");
    try { await update(patch); }
    catch (error) { setNotice(error instanceof Error ? error.message : "操作未完成。"); }
    finally { setWaiting(false); }
  };
  const source = () => {
    setNotice("");
    void call("browser.open", { url: `https://data.worldbank.org/indicator/${metrics[snapshot.metric][1]}` })
      .catch((e: Error) => setNotice(e.message));
  };
  return <section className="bench-results" data-workbench-id={snapshot.id} data-workbench-version={snapshot.version}>
    <header className="bench-heading">
      <div>
        <h2>{snapshot.metric === "gdp" ? "人均 GDP" : title}</h2>
        <p className="bench-period">{snapshot.start}–{snapshot.end} · {units}</p>
      </div>
      <div className="bench-heading-actions">
      {onInspectRows && <Button variant="quiet" onClick={onInspectRows}>{inspectingRows ? "返回趋势" : "查看原始数据"}</Button>}
      <div className="bench-filter-anchor" ref={filterAnchor} onKeyDown={event => {
        if (filterOpen && event.key === "Escape") {
          event.preventDefault(); event.stopPropagation();
          setFilterOpen(false); filterButton.current?.focus();
        }
      }}>
        <Button type="button" ref={filterButton} variant="quiet" className="bench-filter-button"
          aria-expanded={filterOpen} aria-controls={filterOpen ? `bench-filter-${snapshot.id}` : undefined}
          onClick={() => setFilterOpen(open => !open)}>筛选</Button>
        {filterOpen && <div id={`bench-filter-${snapshot.id}`} className="bench-filter-popover">
          <WorkbenchFilters snapshot={snapshot} update={update} />
        </div>}
      </div>
      </div>
    </header>
    {inspectingRows && <WorkbenchRows snapshot={snapshot} />}
    {!inspectingRows && <section className="bench-panel" aria-label="趋势与年度读数">
      <div className="bench-segmented" role="group" aria-label="快速选择时间范围">
        {spans.map(({label,first}) => <button key={label} type="button"
          aria-pressed={first === snapshot.start && endOfSource === snapshot.end}
          disabled={waiting} onClick={() => void action({ start: first, end: endOfSource })}>{label}</button>)}
      </div>
      {pointYear !== undefined && <div className="bench-summary">
        {gap !== undefined
          ? <div className="bench-hero">
            <p>最高与最低相差</p>
            <p className="bench-total">{figures.format(gap)} <span>美元</span></p>
            <p className="bench-description">{high.name}与{low!.name} · {pointYear} 年</p>
          </div>
          : <div className="bench-hero">
            <p>{high?.name ?? ""} · {pointYear} 年</p>
            <p className="bench-total">{high ? figures.format(high.value) : "暂无"} <span>{high ? "美元" : ""}</span></p>
          </div>}
        <div className="bench-readout">
          <label htmlFor={`bench-year-${snapshot.id}`}>读数年份</label>
          <Select compact tone="canvas" id={`bench-year-${snapshot.id}`} aria-label="读取年份" value={String(pointYear)}
            onChange={e => setSelectedYear(Number(e.target.value))}>
            {available.map(year => <option key={year} value={year}>{year} 年</option>)}
          </Select>
        </div>
      </div>}
      {latest !== undefined && <Suspense fallback={<p className="bench-status">正在绘制趋势…</p>}>
        <AnnualTrendChart first={snapshot.start} last={snapshot.end} series={series} label={`${title}趋势`} includeZero
          onYear={year => setSelectedYear(year)} />
      </Suspense>}
      {pointYear !== undefined && <dl className="bench-values" aria-label={`${pointYear} 年读数`}>
        {series.map(item => {
          const value = item.points.find(([year]) => year === pointYear)?.[1];
          return <div key={item.code} data-country={item.code}>
            <dt><i aria-hidden="true" data-dash={item.dash || undefined} />{item.name}</dt>
            <dd>{typeof value === "number" ? figures.format(value) : "暂无"}</dd>
          </div>;
        })}
      </dl>}
      <div className="bench-status" role="status" data-ready={snapshot.phase === "complete" && latest !== undefined || undefined}>
        {started ? `已收到 ${Object.keys(snapshot.series).length} / ${active.length} 个国家的数据`
          : snapshot.phase === "stopped" ? "已停止加载"
          : snapshot.phase === "failed" ? "未能取得数据，请重试"
          : snapshot.phase === "partial" ? "已显示可用数据，部分国家未取得数据"
          : latest !== undefined ? "数据已更新" : "这个年份范围没有可用数据"}
      </div>
      {snapshot.failures.length > 0 && <p className="bench-status">未取得：{snapshot.failures.map(c => names[c]).join("、")}</p>}
    </section>}
    {notice && <p role="alert">{notice}</p>}
    <footer className="bench-foot">
      <button className="bench-source" type="button" onClick={source}>来源：世界银行</button>
      {started
        ? <Button variant="quiet" disabled={waiting} onClick={() => void action({ action: "stop" })}>停止取数</Button>
        : snapshot.phase !== "complete" && <Button variant="quiet" disabled={waiting} onClick={() => void action({ action: "refresh" })}>重试取数</Button>}
    </footer>
  </section>;
}
