import type { ReplyComponent } from "../contracts/panel";
import { pageGrid } from "../pageLayout";
import { memo, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { FigureAnnotationContext, FigureInsightContext, SharedFigureLegendContext, SharedFigureScaleContext, SharedFigureSeriesContext } from "../panel/figureActions";
import { ReplyCard } from "../ReplyCard";
import { usePanelFocus } from "../panel/focus";
import { Select } from "../design-system/components/FormControls";
import { canonicalYear, linkedPeriods, type PeriodView, SharedPeriodContext } from "../panel/sharedPeriod";
import { sharedBarLegend, type AnswerSlot, type FigureScale } from "../answerComposition";
import { useChartColors } from "../design-system/charts/theme";
import { figureMeasure } from "./figureMeasure";

const Card = memo(ReplyCard);

// Attach an existing subtree at its new location, rather than unmounting the
// chart and resetting zoom or selection when the user adjusts the layout.
export function MovableFigure({ part, block, messageId, unfinished, destinations, insight, annotation, sharedLegend, scale, selectedSeries }: {
  part: ReplyComponent; block: number; messageId?: number; unfinished?: boolean;
  destinations: Map<number, HTMLDivElement>; insight?: string; annotation?: AnswerSlot["annotation"]; sharedLegend?: boolean; scale?: FigureScale; selectedSeries?: string;
}) {
  const [host] = useState(() => Object.assign(document.createElement("div"), {className:"reply-figure-mount"}));
  const {min,max,interval} = scale ?? {};
  const stableScale = useMemo(() => min === undefined || max === undefined || interval === undefined
    ? undefined : {min,max,interval}, [min,max,interval]);
  useLayoutEffect(() => {
    const destination = destinations.get(block);
    if (!destination || host.parentElement === destination) return;
    const active = host.contains(document.activeElement) ? document.activeElement : null;
    destination.appendChild(host);
    if (active instanceof HTMLElement) active.focus({preventScroll: true});
  });
  useLayoutEffect(() => () => host.remove(), [host]);
  return createPortal(<FigureAnnotationContext.Provider value={annotation}><FigureInsightContext.Provider value={insight}>
    <SharedFigureLegendContext.Provider value={Boolean(sharedLegend)}>
      <SharedFigureSeriesContext.Provider value={selectedSeries}>
      <SharedFigureScaleContext.Provider value={stableScale}>
        <Card part={part} messageId={messageId} block={block} inProgress={unfinished} />
      </SharedFigureScaleContext.Provider>
      </SharedFigureSeriesContext.Provider>
    </SharedFigureLegendContext.Provider>
  </FigureInsightContext.Provider></FigureAnnotationContext.Provider>, host);
}

export function LinkedCharts({parts, year, years, setPeriod, messageId}: {
  parts: ReplyComponent[]; year?: string; years?: number; setPeriod: (view: PeriodView) => void; messageId?: number;
}) {
  const linked = useMemo(() => linkedPeriods(parts), [parts]);
  const focus = usePanelFocus();
  if (!linked) return null;
  const last = Number(linked.years.at(-1));
  const earliest = years ? last - years + 1 : -Infinity;
  const shown = linked.years.filter(value => Number(value) >= earliest);
  const selected = year && shown.includes(year) ? year : shown.at(-1);
  const rangeChoices = [2, 3, 5, 10].filter(n => n < last - Number(linked.years[0]) + 1);
  if (years && !rangeChoices.includes(years)) rangeChoices.push(years);
  rangeChoices.sort((a,b) => a-b);
  const update = (nextYear: string | undefined, nextYears: number | undefined) => {
    if (!nextYear) return;
    setPeriod({year:nextYear, years:nextYears});
    const first = linked.group[0]!;
    if (messageId && focus) focus.publish({message:messageId, block:parts.indexOf(first),
      title:first.title, state:{}, metrics:[], label:`同源数据 · ${nextYear} 年`,
      period:{year:nextYear, ...(nextYears ? {years:nextYears} : {})}});
  };
  const pick = (value: string) => { if (shown.includes(value)) update(value, years); };
  return <section className="reply-linked-period" aria-label="同源数据联动">
    <div className="reply-linked-period-controls">
      <label>查看年份 <Select compact value={selected ?? ""} onChange={event => pick(event.currentTarget.value)}>
        {shown.map(value => <option key={value} value={value}>{value}</option>)}
      </Select></label>
      <label>时间范围 <Select compact value={years ?? 0} onChange={event => {
        const next = Number(event.currentTarget.value) || undefined;
        const nextYear = selected && (!next || Number(selected) >= last - next + 1) ? selected : linked.years.at(-1);
        update(nextYear, next);
      }}>
        <option value={0}>全部年份</option>
        {rangeChoices.map(n => <option key={n} value={n}>最近 {n} 年</option>)}
      </Select></label>
      <span>{years ? `最近 ${years} 年` : "全部年份"} · {shown[0]}{shown.length > 1 ? "–" + shown.at(-1) : ""}</span>
    </div>
    <div className="reply-section-figures" data-figure-layout="reading" data-page-grid ref={pageGrid(linked.group.map(figureMeasure))}>{linked.group.map(part => {
      const chart = part.layout;
      if (chart.type !== "chart") return null;
      const indexes = chart.categories!.flatMap((label, i) => Number(canonicalYear(label)) >= earliest ? [i] : []);
      const cropped: ReplyComponent = !years ? part : {...part, layout:{...chart,
        categories: indexes.map(i => chart.categories![i]!),
        series: chart.series.map(item => ({...item, values: indexes.map(i => Array.isArray(item.values) ? item.values[i] ?? null : null)})),
      }};
      return <section key={parts.indexOf(part)} className="reply-chart-slot" data-chart-slot={part.title}>
        {indexes.length ? <SharedPeriodContext.Provider value={{year:selected,pick}}>
          <Card part={cropped} messageId={messageId} block={parts.indexOf(part)} />
        </SharedPeriodContext.Provider>
        : <div className="reply-chart-placeholder"><span>{part.title}</span><small>此范围无数据</small></div>}
      </section>;
    })}</div>
    <div className="reply-linked-period-readout table-scroll" aria-live="polite">
      <table aria-label="所选年份的数据">
        <thead><tr><th scope="col">指标</th><th scope="col">数值</th></tr></thead>
        <tbody>{linked.group.map(part => {
          if (part.layout.type !== "chart") return null;
          const chart = part.layout;
          const at = chart.categories!.findIndex(label => canonicalYear(label) === selected);
          const values = chart.series[0]?.values;
          const value = at < 0 || !Array.isArray(values) ? null : values[at];
          const unit = chart.series[0]?.unit ?? chart.y?.unit ?? "";
          return <tr key={parts.indexOf(part)}>
            <th scope="row">{part.title}</th><td>{value == null ? "无数据" : `${value.toLocaleString("zh-CN", {maximumFractionDigits:12})}${unit ? " " + unit : ""}`}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

export function SharedReportLegend({legend, active, onChange}: {legend: NonNullable<ReturnType<typeof sharedBarLegend>>;
  active?: string; onChange?: (value: string | undefined) => void}) {
  const colors = useChartColors().bars[legend.palette];
  return <div className="reply-shared-legend-wrap">
    {onChange && <label>对照对象 <Select compact value={active ?? ""} onChange={event=>onChange(event.currentTarget.value || undefined)}>
      <option value="">全部对象</option>
      {legend.labels.map(label=><option key={label} value={label}>{label}</option>)}
    </Select></label>}
    <ul className="reply-shared-legend" aria-label="共用图例">{legend.labels.map((label,index)=>
      <li key={label} data-filtered={active !== undefined && active !== label || undefined}>
        <span aria-hidden="true" style={{background:index ? colors.strong : colors.quiet}}/>{label}
      </li>)}</ul>
  </div>;
}
