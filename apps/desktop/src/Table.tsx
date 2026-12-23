import {tableGeometry} from "./contentMeasure";
import { Button } from "./design-system/components/Button";
import { Disclosure } from "./design-system/components/Disclosure";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "./design-system/components/Table";
import "./sortable-table.css";
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown } from "lucide-react";

const collator = new Intl.Collator("zh-CN", { numeric: true });
const parenthesizedUnit = /^(.*?)([（(][^（）()]{1,8}[）)])$/u;
const writtenNumber = /^([+−-]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+))(?:[eE]([+−-]?\d+))?([%％]?)$/;
const absent = /^(?:—|–|-)?$/u;

function decimalParts(value: string) {
  const [, mantissa, exponent] = writtenNumber.exec(value.trim())!;
  const [whole, fraction = ""] = mantissa.replace(/^[+−-]|,/g, "").split(".");
  const digits = whole + fraction;
  const leading = digits.match(/^0*/)![0].length;
  const significant = digits.slice(leading).replace(/0+$/, "");
  const sign = !significant ? 0 : /^[-−]/.test(mantissa) ? -1 : 1;
  // Compare scale and significant digits without materializing exponent-sized strings.
  const magnitude = sign ? BigInt(whole.length - leading) + BigInt((exponent ?? "0").replace("−", "-")) : 0n;
  return {significant, sign, magnitude};
}

function compareNumbers(left: string, right: string) {
  const a = decimalParts(left), b = decimalParts(right);
  if (a.sign !== b.sign) return a.sign - b.sign;
  const magnitude = a.magnitude < b.magnitude ? -1 : a.magnitude > b.magnitude ? 1 : 0;
  const significand = a.significant < b.significant ? -1 : a.significant > b.significant ? 1 : 0;
  return a.sign * (magnitude || significand);
}

/** Use a numeric column only when every present value has the same numeric format and unit. */
export function tableNumericColumns(columns: readonly unknown[], rows: readonly (readonly string[])[]) {
  return columns.map((_, column) => {
    let percent: boolean | undefined;
    for (const row of rows) {
      const value = row[column]?.trim() ?? "";
      if (absent.test(value)) continue;
      const match = writtenNumber.exec(value);
      if (!match || (percent !== undefined && percent !== Boolean(match[3]))) return false;
      percent = Boolean(match[3]);
    }
    return percent !== undefined;
  });
}

export function tableSummaryColumn(columns: readonly unknown[], rows: readonly (readonly string[])[],
  start = 1, numeric = tableNumericColumns(columns, rows)) {
  const metric = numeric.findIndex((value, index) => index >= start && value);
  if (metric !== -1) return metric;
  return columns.findIndex((_, index) => index >= start
    && rows.some(row => !!row[index]?.trim())
    && rows.every(row => (row[index]?.trim().length ?? 0) <= 18));
}

export function CompactTableRecord({ title, metric, fields, selected, children }: {
  title: string;
  metric?: { label: string; value: string };
  fields: { label: string; value: string }[];
  selected?: boolean;
  children?: ReactNode;
}) {
  return <Disclosure className="compact-table-record" indicator={false} selected={selected}
    triggerLabel={`展开记录：${title}${metric ? `，${metric.label}：${metric.value}` : ""}`} label={<>
      <strong>{title}</strong>
      {metric && <span className="compact-table-summary-value" aria-label={`${metric.label}：${metric.value}`}>{metric.value}</span>}
      <ChevronRight size={14} aria-hidden="true" />
    </>}>
    <dl>{fields.map(({label, value}, index) => <div key={index}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}</dl>
    {children && <div className="compact-table-row-actions">{children}</div>}
  </Disclosure>;
}

/** 可排序表格：回答组件、面板与表格实例共用同一套排序行为。 */
export function SortableTable({
  label,
  columns,
  rows,
  onSelect,
}: {
  label: string;
  columns: string[];
  rows: string[][];
  onSelect?: (row: string[]) => void;
}) {
  const columnsKey = JSON.stringify(columns);
  const [selection, setSort] = useState<{
    columnsKey: string;
    column: number;
    descending: boolean;
  } | null>(null);
  const sort = selection?.columnsKey === columnsKey ? selection : null;
  const numeric = useMemo(() => tableNumericColumns(columns, rows), [columns, rows]);
  const prose = useMemo(() => columns.map((_, column) =>
    rows.some(row => (row[column]?.trim().length ?? 0) >= 36)), [columns, rows]);
  const hasProse = prose.some(Boolean);
  const compact = columns.length >= 7 ? "wide" : columns.length >= 5 ? "dense"
    : columns.length === 4 ? "medium" : columns.length === 3 &&
      rows.some(row => row.slice(1).some(value => (value?.trim().length ?? 0) >= 9)) ? "standard" : undefined;
  const leadingMetric = compact ? tableSummaryColumn(columns, rows, 1, numeric) : -1;
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = shell.current;
    if (!root || !compact || !onSelect) return;
    let previous: {element: HTMLElement; row: HTMLElement; index: string} | undefined;
    function trackFocus(event: Event) {
      const element = event.target;
      const row = element instanceof HTMLElement ? element.closest<HTMLElement>("[data-table-record]") : null;
      previous = row && root!.contains(row) && element instanceof HTMLElement
        ? {element, row, index: row.dataset.tableRecord!} : undefined;
    }
    function clearOutside(event: Event) {
      if (event.target instanceof Node && !root!.contains(event.target)) previous = undefined;
    }
    function moveFocus() {
      if (!previous?.element.isConnected || previous.row.getClientRects().length) return;
      if (document.activeElement !== previous.element && document.activeElement !== document.body) return;
      const peers = root!.querySelectorAll<HTMLElement>(`[data-table-record="${previous.index}"]`);
      for (const peer of peers) {
        if (peer === previous.row || !peer.getClientRects().length) continue;
        (peer.tagName === "TR" ? peer : peer.querySelector<HTMLButtonElement>(".disclosure-trigger"))?.focus();
        return;
      }
    }
    const observer = new ResizeObserver(moveFocus);
    observer.observe(root);
    document.addEventListener("focusin", trackFocus);
    document.addEventListener("pointerdown", clearOutside, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("focusin", trackFocus);
      document.removeEventListener("pointerdown", clearOutside, true);
    };
  }, [compact, Boolean(onSelect)]);

  function toggleSort(index: number) {
    setSort(current => ({columnsKey, column:index,
      descending:current?.columnsKey === columnsKey && current.column === index && !current.descending}));
  }
  // 说明列优先；数值列比普通短文本多保留一些空间给字段名、单位和排序图标。
  const geometry = useMemo(()=>tableGeometry(columns,rows,true),[columns,rows]);
  const weights = geometry.cells.map(cell=>cell.ideal);
  const totalWeight = geometry.ideal;
  const records = rows.map((row, index) => ({ row, index }));
  const ordered = sort ? records.sort(({row:a}, {row:b}) => {
    const { column, descending } = sort;
    const left = a[column] ?? "", right = b[column] ?? "";
    let order;
    if (numeric[column]) {
      const missing = Number(absent.test(left.trim())) - Number(absent.test(right.trim()));
      if (missing) return missing;
      order = absent.test(left.trim()) ? 0 : compareNumbers(left, right);
    } else {
      order = collator.compare(left, right);
    }
    return descending ? -order : order;
  }) : records;
  return (
    <div ref={shell} className="table-scroll @container" data-content-table="" data-prose={hasProse || undefined} data-table-density={compact}
      style={{"--table-min":`${geometry.min}px`,"--table-ideal":`${geometry.ideal}px`} as React.CSSProperties}>
      <div className="full-sortable-table"><Table aria-label={label}>
        {totalWeight>0 && <colgroup>
          {weights.map((weight, index) => <col key={index} style={{width: `${weight / totalWeight * 100}%`}} />)}
        </colgroup>}
        <TableHeader>
          <TableRow>
            {columns.map((title, index) => {
              const active = sort?.column === index;
              const withUnit = numeric[index] ? parenthesizedUnit.exec(title) : null;
              const Icon = active
                ? sort.descending
                  ? ArrowDown
                  : ArrowUp
                : ChevronsUpDown;
              return (
                <TableHead
                  key={index}
                  scope="col"
                  align={numeric[index] ? "right" : "left"}
                  aria-sort={
                    active
                      ? sort.descending
                        ? "descending"
                        : "ascending"
                      : "none"
                  }
                >
                  <Button variant="bare"
                    aria-label={title}
                    onClick={() => toggleSort(index)}
                  >
                    <span className="sortable-heading-caption">
                      {withUnit ? <>{withUnit[1]}<wbr /><span className="sortable-heading-unit">{withUnit[2]}</span></> : title}
                    </span>
                    <Icon size={13} aria-hidden="true" />
                  </Button>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ordered.map(({row,index}) => (
            <TableRow
              key={index}
              data-table-record={compact && onSelect ? index : undefined}
              className={onSelect ? "selectable" : undefined}
              tabIndex={onSelect ? 0 : undefined}
              onClick={onSelect ? () => onSelect(row) : undefined}
              onKeyDown={
                onSelect
                  ? (event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      onSelect(row);
                    }
                  : undefined
              }
            >
              {row.map((value, column) => (
                <TableCell key={column} align={numeric[column] ? "right" : "left"}>{value}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table></div>
      {compact && <section className="compact-table-records sortable-table-records" aria-label={label}>
        <div className="compact-table-controls">
        <Disclosure className="compact-table-sort" label={<>排序{sort ? `：${columns[sort.column]}（${sort.descending ? "降序" : "升序"}）` : ""}</>}>
          <div aria-label="排序字段">
            {columns.map((title, index) => <Button variant="bare" type="button" key={index}
              aria-pressed={sort?.column === index} onClick={() => toggleSort(index)}>{title}</Button>)}
          </div>
        </Disclosure>
        {leadingMetric > 0 && <p className="compact-table-metric-heading">{columns[leadingMetric]}</p>}
        </div>
        <ol>
          {ordered.map(({row,index}) => <li key={index} data-table-record={onSelect ? index : undefined}>
            <CompactTableRecord title={row[0] || "—"}
              metric={leadingMetric > 0 ? {label:columns[leadingMetric], value:row[leadingMetric] || "—"} : undefined}
              fields={columns.slice(1).map((label, index) => ({label, value:row[index + 1] || "—"}))}>
              {onSelect && <Button variant="bare" type="button" onClick={() => onSelect(row)}>
                选择这条记录
              </Button>}
            </CompactTableRecord>
          </li>)}
        </ol>
      </section>}
    </div>
  );
}
