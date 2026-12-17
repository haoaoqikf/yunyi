import type { ReactNode } from "react";
import type { ResultArrangement } from "./design-system/components/ResultBlocks";
import { ContentComparison } from "./design-system/components/ContentComparison";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "./design-system/components/Table";
import { WebLinkContext } from "./webLink";
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from "react";
import { readWorkspaceYear, saveWorkspaceYear } from "./workspaceTask";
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
  objective: string;
  metric: Metric;
  countries: Country[];
  start: number;
  end: number;
  phase: "loading" | "complete" | "partial" | "failed" | "stopped" | "interrupted";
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
// The workbench source retains up to cents. Keep that precision in the
// summary and chart readout without adding trailing zeroes to whole values.
const figures = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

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

function WorkbenchRows({ snapshot, selectedYear, selectYear }: {
  snapshot: WorkbenchSnapshot; selectedYear?: number; selectYear: (year: number) => void;
}) {
  const rows = new Map(snapshot.countries.map(code => [code, new Map(snapshot.series[code] ?? [])]));
  const years = Array.from({ length: snapshot.end - snapshot.start + 1 }, (_, i) => snapshot.end - i);
  return <div className="bench-raw-data" tabIndex={0} role="region" aria-label="原始数据滚动区"
    data-task-key={`analysis-${snapshot.id}`} data-task-version={snapshot.version}>
    <Table aria-label="原始数据">
      <caption>{metrics[snapshot.metric][0]} · {units}</caption>
      <TableHeader><TableRow><TableHead scope="col">年份</TableHead>{snapshot.countries.map(code => <TableHead scope="col" key={code}>{names[code]}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{years.map(year => <TableRow key={year} data-selected={year === selectedYear || undefined}><TableHead scope="row">
        {snapshot.countries.some(code => rows.get(code)?.has(year))
          ? <Button type="button" variant="bare" className="bench-row-year" aria-label={`读取 ${year} 年`}
              aria-pressed={year === selectedYear} onClick={() => selectYear(year)}>{year}</Button>
          : year}
        </TableHead>
        {snapshot.countries.map(code => {
          const value = rows.get(code)?.get(year);
          return <TableCell key={code} data-missing={value === undefined || undefined}>{value === undefined ? "—" : String(value)}</TableCell>;
        })}
      </TableRow>)}</TableBody>
    </Table>
  </div>;
}

export function WorkbenchResults({ snapshot, update, rawVisible, onInspectRows, response, arrangement }: {
  snapshot: WorkbenchSnapshot; update: WorkbenchUpdate;
  rawVisible: boolean; onInspectRows: () => void;
  response?: ReactNode;
  arrangement?: ResultArrangement;
}) {
  const [notice, setNotice] = useState("");
  const [selectedYear, setSelectedYear] = useState(() => readWorkspaceYear(snapshot.id));
  function selectYear(year: number) {
    setSelectedYear(year);
    saveWorkspaceYear(snapshot.id, year);
  }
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
  const hasYearGaps = (snapshot.phase === "complete" || snapshot.phase === "partial") && series.some(item =>
    item.points.some(([, value]) => value !== null) && item.points.some(([, value]) => value === null));
  const pointYear = selectedYear !== null && available.includes(selectedYear) ? selectedYear : latest;
  const pickedYear = selectedYear !== null && selectedYear === pointYear ? selectedYear : undefined;
  const started = snapshot.phase === "loading";
  const endOfSource = Math.max(1960, Math.min(new Date().getFullYear() - 1,
    Math.max(snapshot.end, ...active.map(c => snapshot.series[c]?.at(-1)?.[0] ?? 1960))));
  const spans = [10, 20, 40, 0].map(span => ({
    label: span ? `${span} 年` : "全部", first: span ? Math.max(1960, endOfSource - span + 1) : 1960,
  }));
  const readings = series.map(({code, dash, name, points}) => ({
    code, dash, name, value: points.find(([year]) => year === pointYear)?.[1],
  }));
  const comparisons = readings.flatMap(item =>
    typeof item.value === "number" ? [{ name: item.name, value: item.value }] : []
  ).sort((a,b) => b.value - a.value);
  const missingReadings = readings.filter(item => typeof item.value !== "number").map(item => item.name);
  const high = comparisons[0], low = comparisons.at(-1);
  const gap = high && low && comparisons.length > 1
    ? (Math.round(high.value * 100) - Math.round(low.value * 100)) / 100 : undefined;
  const action = async (patch: WorkbenchPatch) => {
    setWaiting(true); setNotice("");
    try { await update(patch); }
    catch (error) { setNotice(error instanceof Error ? error.message : "操作未完成。"); }
    finally { setWaiting(false); }
  };
  const openWeb = useContext(WebLinkContext);
  const source = () => openWeb?.(`https://data.worldbank.org/indicator/${metrics[snapshot.metric][1]}`);
  return <section className="bench-results" data-show-source={rawVisible || undefined} data-workbench-id={snapshot.id} data-workbench-version={snapshot.version}>
    <header className="bench-heading">
      <div>
        <h2>{snapshot.metric === "gdp" ? "人均 GDP" : title}</h2>
        <p className="bench-period">{snapshot.start}–{snapshot.end} · {units}</p>
      </div>
      <div className="bench-heading-actions">
      <Button variant="quiet" aria-pressed={rawVisible} onClick={onInspectRows}>{rawVisible ? "收起原始数据" : "查看原始数据"}</Button>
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
    <ContentComparison detailVisible={rawVisible} detailLabel="原始数据" detail={<WorkbenchRows snapshot={snapshot} selectedYear={pickedYear} selectYear={selectYear} />} arrangement={arrangement}>
      {response}
    <section className="bench-panel" aria-label="趋势与年度读数">
      <div className="bench-segmented" role="group" aria-label="快速选择时间范围">
        {spans.map(({label,first}) => <Button variant="bare" key={label} type="button"
          aria-pressed={first === snapshot.start && endOfSource === snapshot.end}
          disabled={waiting} onClick={() => void action({ start: first, end: endOfSource })}>{label}</Button>)}
      </div>
      {pointYear !== undefined && <div className="bench-summary">
        <div className="bench-hero">
          {gap !== undefined
            ? <>
              <p>{missingReadings.length ? "有数据国家的最高与最低相差" : "最高与最低相差"}</p>
              <p className="bench-total">{figures.format(gap)} <span>美元</span></p>
              <p className="bench-description">{high.name}与{low!.name} · {pointYear} 年</p>
            </>
            : <>
              <p>{high?.name ?? ""} · {pointYear} 年</p>
              <p className="bench-total">{high ? figures.format(high.value) : "暂无"} <span>{high ? "美元" : ""}</span></p>
            </>}
          {missingReadings.length > 0 && <p className="bench-description">{missingReadings.join("、")}暂无 {pointYear} 年数据。</p>}
        </div>
        <div className="bench-readout">
          <label htmlFor={`bench-year-${snapshot.id}`}>读数年份</label>
          <Select compact tone="canvas" id={`bench-year-${snapshot.id}`} aria-label="读取年份" value={String(pointYear)}
            onChange={e => selectYear(Number(e.target.value))}>
            {available.map(year => <option key={year} value={year}>{year} 年</option>)}
          </Select>
        </div>
      </div>}
      {hasYearGaps && <p className="bench-status">有些年份没有数据，曲线不会跨过缺口连线。</p>}
      {latest !== undefined && <Suspense fallback={<p className="bench-status">正在绘制趋势…</p>}>
        <AnnualTrendChart first={snapshot.start} last={snapshot.end} series={series} label={`${title}趋势`} includeZero
          onYear={selectYear} linkedYear={pickedYear ?? null} />
      </Suspense>}
      {pointYear !== undefined && <dl className="bench-values" aria-label={`${pointYear} 年读数`}>
        {readings.map(({code, dash, name, value}) => <div key={code} data-country={code}>
          <dt><i aria-hidden="true" data-dash={dash || undefined} />{name}</dt>
          <dd>{typeof value === "number" ? figures.format(value) : "暂无"}</dd>
        </div>)}
      </dl>}
      <div className="bench-status" role="status" data-ready={snapshot.phase === "complete" && latest !== undefined || undefined}>
        {started ? `已收到 ${Object.keys(snapshot.series).length} / ${active.length} 个国家的数据`
          : snapshot.phase === "stopped" ? "已停止加载"
          : snapshot.phase === "interrupted" ? "上次加载已中断，可手动重新加载"
          : snapshot.phase === "failed" ? "未能取得数据，请重试"
          : snapshot.phase === "partial" ? "已显示可用数据，部分国家未取得数据"
          : latest !== undefined ? "数据已更新" : "这个年份范围没有可用数据"}
      </div>
      {snapshot.failures.length > 0 && <p className="bench-status">未取得：{snapshot.failures.map(c => names[c]).join("、")}</p>}
    </section>
    </ContentComparison>
    {notice && <p role="alert">{notice}</p>}
    <footer className="bench-foot">
      <Button variant="bare" className="bench-source" type="button" onClick={source}>来源：世界银行</Button>
      {started
        ? <Button variant="quiet" disabled={waiting} onClick={() => void action({ action: "stop" })}>停止取数</Button>
        : snapshot.phase !== "complete" && <Button variant="quiet" disabled={waiting} onClick={() => void action({ action: "refresh" })}>重试取数</Button>}
    </footer>
  </section>;
}
