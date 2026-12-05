import React, { useMemo } from "react";
// 仅通过公开分组件入口引入需要的代码和样式，不装载 AgentInterface 或完整生成目录。
import { createTheme, ThemeProvider } from "@openuidev/react-ui/ThemeProvider";
import { LineChart } from "@openuidev/react-ui/Charts/LineChart";
import { Slider } from "@openuidev/react-ui/Slider";
import { Table, TableHeader, TableHead, TableRow, TableBody, TableCell } from "@openuidev/react-ui/Table";
import "@openuidev/react-ui/styles/charts.css";
import "@openuidev/react-ui/styles/slider.css";
import "@openuidev/react-ui/styles/table.css";
import { useChartColors } from "../../apps/desktop/src/design-system/charts/theme";
import { MAX, MIN, PRIMARY, SECONDARY, TABLE_COLUMNS, UNIT } from "./scenario.mjs";

const palette = createTheme({
  background: "var(--canvas)", foreground: "var(--surface)", sunk: "var(--workspace-surface)",
  popoverBackground: "var(--surface)", borderDefault: "var(--line)", borderInteractive: "var(--control-line)",
  textNeutralPrimary: "var(--ink)", textNeutralSecondary: "var(--muted)", textNeutralTertiary: "var(--muted)",
  interactiveAccentDefault: "var(--action-fill)", interactiveAccentHover: "var(--blue)",
  fontBody: "var(--font-ui)", fontHeading: "var(--font-ui)", fontLabel: "var(--font-ui)", fontNumbers: "var(--numeric-font)",
  spaceS: "var(--space-2)", spaceM: "var(--space-4)", radiusXs: "var(--radius-1)", radiusM: "var(--radius-2)",
});

function VendorTable({ data, select }) {
  return <Table aria-label="关键年份">
    <TableHeader><TableRow>{TABLE_COLUMNS.map((column, index) =>
      <TableHead key={column} scope="col" align={index ? "right" : "left"}>{column}</TableHead>
    )}</TableRow></TableHeader>
    <TableBody>{data.rows.map(row => {
      const year = Number(row[0].split("年")[0].trim());
      const pick = () => select(year);
      return <TableRow key={row[0]} tabIndex={0} onClick={pick} onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pick(); }
      }}>
        {row.map((cell, index) => <TableCell key={index} align={index ? "right" : "left"}>{cell}</TableCell>)}
      </TableRow>;
    })}</TableBody>
  </Table>;
}

const headlineAmount = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 1, maximumFractionDigits: 1});
const probeGap = new URLSearchParams(location.search).get("probe") === "missing";

export default function Vendor({ appearance, themed, data, changeYears, select }) {
  const colors = useChartColors();
  const points = useMemo(() => data.samples.map(row => ({
    年份: String(row.year), [PRIMARY]: probeGap && row.year === 8 ? null : row.primary, [SECONDARY]: row.secondary,
  })), [data.samples]);
  const styles = themed ? palette : undefined;
  return <div className={themed ? "sample-vendor themed" : "sample-vendor default"} data-vendor-comparison>
    <ThemeProvider cssSelector="[data-vendor-comparison]" mode={appearance} lightTheme={styles} darkTheme={styles}>
      <div className="sample-vendor-result">
        <span>{data.years} 年后的差额</span>
        <strong>{headlineAmount.format(data.difference)} <small>{UNIT}</small></strong>
      </div>
      <div className="sample-vendor-plot" role="img" aria-label="期末资产变化（折线图）">
        <LineChart data={points} categoryKey="年份" height={280} condensed variant="linear"
          xAxisLabel="年" yAxisLabel={UNIT} onClick={item => select(Number(item.年份))}
          customPalette={themed ? [colors.line, colors.series[1]] : undefined}
          yTickCount={themed ? 4 : undefined} crosshair={themed} />
      </div>
      {probeGap && <p className="sample-footnote" role="status">排查模式：折线样本第 8 年的 7% 系列缺失，其他口径不变。</p>}
      <aside className="sample-vendor-insight" aria-label="核心洞察">
        <span>核心洞察</span> <strong>{data.share}%</strong> 的最终差额在后 {data.years - data.half} 年累积。
      </aside>
      <div className="sample-control" role="group" aria-labelledby="vendor-years-label">
        <span id="vendor-years-label">投资年限 <b>{data.years} 年</b></span>
        <Slider aria-labelledby="vendor-years-label" aria-label="投资年限" variant="continuous"
          min={MIN} max={MAX} step={1} value={[data.years]} onValueChange={values => changeYears(values[0])} />
      </div>
      <VendorTable data={data} select={select} />
    </ThemeProvider>
  </div>;
}
