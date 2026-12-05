import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { call } from "./client";
import { Button } from "./design-system/components/Button";
import { useChartColors } from "./design-system/charts/theme";
import "./data-workbench.css";

const CommonChart = lazy(() => import("./design-system/charts/CommonChart").then(mod => ({ default: mod.CommonChart })));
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
    <h2>数据筛选</h2>
    <fieldset disabled={waiting}>
      <legend>指标</legend>
      <select aria-label="指标" value={snapshot.metric} onChange={e => void submit({ metric: e.target.value as Metric })}>
        <option value="gdp">人均 GDP</option>
        <option value="gni">人均国民总收入</option>
      </select>
    </fieldset>
    <fieldset disabled={waiting}>
      <legend>国家</legend>
      <div className="bench-countries">{countries.map(country => {
        const checked = snapshot.countries.includes(country);
        return <label key={country}><input type="checkbox" checked={checked} disabled={checked && snapshot.countries.length === 1}
          onChange={() => void submit({
            countries: checked ? snapshot.countries.filter(c => c !== country)
              : countries.filter(c => c === country || snapshot.countries.includes(c)),
          })} />{names[country]}</label>;
      })}</div>
    </fieldset>
    <form onSubmit={event => {
      event.preventDefault();
      void submit({ start: Number(first), end: Number(last) });
    }}>
      <fieldset disabled={waiting}>
        <legend>年份</legend>
        <div className="bench-years">
          <input type="number" aria-label="起始年份" value={first} min={1960} max={Number(last) || new Date().getFullYear()} required onChange={e => setFirst(e.target.value)} />
          <span aria-hidden="true">至</span>
          <input type="number" aria-label="结束年份" value={last} min={Number(first) || 1960} max={new Date().getFullYear()} required onChange={e => setLast(e.target.value)} />
        </div>
        <Button type="submit" disabled={first === String(snapshot.start) && last === String(snapshot.end)}>应用年份</Button>
      </fieldset>
    </form>
    {notice && <p role="alert">{notice}</p>}
  </section>;
}

export function WorkbenchResults({ snapshot, update }: { snapshot: WorkbenchSnapshot; update: WorkbenchUpdate }) {
  const colors = useChartColors();
  const [notice, setNotice] = useState("");
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [waiting, setWaiting] = useState(false);
  const active = snapshot.countries;
  const plotted = useMemo<Record<string, string | number | null>[]>(() => {
    const lookup = new Map(active.map(code => [code, new Map(snapshot.series[code] ?? [])]));
    return Array.from({ length: snapshot.end - snapshot.start + 1 }, (_, i) => {
      const year = snapshot.start + i;
      return { year: String(year), ...Object.fromEntries(active.map(code => [names[code], lookup.get(code)?.get(year) ?? null])) };
    });
  }, [snapshot.start, snapshot.end, snapshot.series, active]);
  const title = metrics[snapshot.metric][0];
  const available = plotted.filter(row => active.some(c => row[names[c]] !== null));
  const latest = available.at(-1);
  const selected = available.find(row => row.year === String(selectedYear));
  const point = selected ?? latest;
  const started = snapshot.phase === "loading";
  const action = async (kind: "refresh" | "stop") => {
    setWaiting(true); setNotice("");
    try { await update({ action: kind }); }
    catch (error) { setNotice(error instanceof Error ? error.message : "操作未完成。"); }
    finally { setWaiting(false); }
  };
  return <section className="bench-results" data-workbench-id={snapshot.id} data-workbench-version={snapshot.version}>
    <header>
      <h2>{title}</h2>
      <p>{snapshot.start}–{snapshot.end} · {units}</p>
    </header>
    <div className="bench-status" role="status">
      {started ? `已收到 ${Object.keys(snapshot.series).length} / ${active.length} 个国家的数据`
        : snapshot.phase === "stopped" ? "已停止加载"
        : snapshot.phase === "failed" ? "未能取得数据，请重试"
        : snapshot.phase === "partial" ? "已显示可用数据，部分国家未取得数据"
        : latest ? "数据已更新" : "这个年份范围没有可用数据"}
    </div>
    {point && <label className="bench-readout">读取年份
      <select aria-label="读取年份" value={String(point.year)} onChange={e => setSelectedYear(Number(e.target.value))}>
        {available.map(row => <option key={row.year} value={String(row.year)}>{row.year}</option>)}
      </select>
    </label>}
    {point && <dl className="bench-values" aria-label={`${point.year} 年读数`}>
      {active.map(code => <div key={code}><dt>{names[code]}</dt><dd>
        {typeof point[names[code]] === "number" ? figures.format(point[names[code]] as number) : "暂无"}
      </dd></div>)}
    </dl>}
    {latest && <Suspense fallback={<p className="bench-status">正在绘制趋势…</p>}>
      <CommonChart chart={{ kind: "line", rows: plotted, key: "year", stacked: false, horizontal: false }}
        label={`${title}趋势`} xLabel="年份" yLabel={units}
        colors={active.map(c => colors.series[countries.indexOf(c)]!)} legend
        select={index => setSelectedYear(Number(plotted[index]?.year) || null)} />
    </Suspense>}
    {snapshot.failures.length > 0 && <p className="bench-status">未取得：{snapshot.failures.map(c => names[c]).join("、")}</p>}
    {notice && <p role="alert">{notice}</p>}
    <footer>
      <Button variant="quiet" onClick={() => {
        setNotice("");
        void call("browser.open", { url: `https://data.worldbank.org/indicator/${metrics[snapshot.metric][1]}` })
          .catch((e: Error) => setNotice(e.message));
      }}>来源：世界银行</Button>
      {started
        ? <Button variant="quiet" disabled={waiting} onClick={() => void action("stop")}>停止取数</Button>
        : snapshot.phase !== "complete" && <Button variant="quiet" disabled={waiting} onClick={() => void action("refresh")}>重试取数</Button>}
    </footer>
  </section>;
}
