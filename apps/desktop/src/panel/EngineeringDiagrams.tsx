import type { DiagramAttribute, DiagramNode } from "../contracts/diagram";
import { useId, useState, type ReactNode, type Ref } from "react";
import { DiagramMaterials, DiagramViewport, useDiagramWidth } from "./DiagramViewport";
import { FigureActions } from "./figureActions";

function short(value: string, capacity: number) {
  let used = 0, result = "";
  for (const character of value) {
    used += /[\u0000-\u007f]/.test(character) ? 1 : 2;
    if (used > capacity) return result.trimEnd() + "…";
    result += character;
  }
  return result;
}

function DiagramBody({ label, kind, width, height, children, transcript, unit, figureRef }: {
  label: string; kind: "gantt" | "er"; width: number; height: number;
  children: ReactNode; transcript: ReactNode; unit?: string; figureRef?: Ref<HTMLElement>;
}) {
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  return (
    <figure ref={figureRef} className="panel-diagram" aria-label={label} data-diagram-kind={kind}>
      <figcaption className="figure-heading">
        <h3>{label}{unit && <small> · {unit}</small>}</h3>
        <FigureActions label="图形选项" disclosure="查看文字结构" open={transcriptOpen}
          toggle={() => setTranscriptOpen((open) => !open)} />
      </figcaption>
      <DiagramViewport label={label}>
        <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`}
          style={{ width: `${width}px`, minWidth: `${Math.min(650, width)}px`, maxWidth: width > 900 ? "none" : "100%" }}>
          {children}
        </svg>
      </DiagramViewport>
      <div className="diagram-transcript" hidden={!transcriptOpen}>{transcript}</div>
    </figure>
  );
}

const DAY_MS = 86400000;
const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** 横轴用 UTC 的日序数，结束日计入；位置与宽度由日期计算，不接受模型给的像素。 */
export function GanttDiagram({ node, label, arrow }: { node: DiagramNode; label: string; arrow: string }) {
  const {figureRef, available} = useDiagramWidth();
  const header = 43, rowHeight = 36;
  const height = header + rowHeight * node.nodes.length + 22;
  const groups = new Map((node.groups ?? []).map((group) => [group.id, group.label]));
  const parsed = node.nodes.map((task, row) => ({
    ...task, row,
    startDay: Date.parse(task.start!) / DAY_MS,
    endDay: Date.parse(task.end!) / DAY_MS + 1,
  }));
  const first = Math.min(...parsed.map((task) => task.startDay));
  const last = Math.max(...parsed.map((task) => task.endDay));
  const span = last - first;
  const firstYear = isoDay(first).slice(0, 4);
  const simpleLabels = parsed.every(task => short(task.label, 12) === task.label &&
    (!task.group || short(groups.get(task.group) ?? "", 16) === groups.get(task.group)));
  // Budget for four short month-day labels before falling back to scrolling.
  const compactLabelWidth = 96, plotEndGutter = 23, tickAdvance = 41;
  const compactMinWidth = compactLabelWidth + plotEndGutter + 4 * tickAdvance;
  const compact = available >= compactMinWidth && available < 650 && span <= 14 && parsed.length <= 5 &&
    firstYear === isoDay(last - 1).slice(0, 4) && simpleLabels;
  const labelWidth = compact ? compactLabelWidth : 166;
  const plotWidth = compact ? available - labelWidth - plotEndGutter : 650;
  const width = labelWidth + plotWidth + plotEndGutter;
  // Keep real day coordinates; thin the labels instead of squeezing them.
  const tickBudget = compact ? Math.max(3, Math.floor(plotWidth / tickAdvance)) : 7;
  const interval = [1, 2, 3, 7, 14, 21, 30, 45, 60, 90, 180, 365]
    .find(value => Math.ceil(span / value) <= tickBudget) ?? 365;
  const ticks = Array.from({ length: Math.ceil(span / interval) }, (_, n) => first + interval * n);
  const x = (day: number) => labelWidth + ((day - first) / span) * plotWidth;
  const y = (row: number) => header + rowHeight * row + rowHeight / 2;
  const tasks = new Map(parsed.map((task) => [task.id, task]));
  return (
    <DiagramBody kind="gantt" label={label} width={width} height={height} figureRef={figureRef}
      unit={compact ? firstYear + " 年，含结束日" : "按日，含结束日"}
      transcript={<>
        <ul>{parsed.map((task) => <li key={task.id}>
          {[task.label, task.group && groups.get(task.group), `${task.start} 至 ${task.end}`,
            task.progress !== undefined && `进度 ${task.progress}%`, task.detail].filter(Boolean).join(" · ")}
        </li>)}</ul>
        {node.edges.length > 0 && <ol>{node.edges.map((edge) => <li key={`${edge.from}/${edge.to}`}>
          {tasks.get(edge.from)?.label} → {tasks.get(edge.to)?.label}{edge.label ? `（${edge.label}）` : ""}
        </li>)}</ol>}
      </>}>
      <defs>
        <linearGradient id={arrow + "-progress"} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="color-mix(in srgb, var(--data-primary) 82%, var(--figure-surface))" />
          <stop offset="100%" stopColor="var(--data-primary)" />
        </linearGradient>
        <marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse"
          markerWidth="8" markerHeight="8" orient="auto">
          <path d="M0,1 L10,5 L0,9 Z" fill="var(--muted)" />
        </marker>
      </defs>
      <rect data-gantt-header x="1" y="7" width={width - 12} height="27" rx="8" fill="var(--yy-figure-group, var(--fill))" />
      <text x="10" y="27" fill="var(--muted)" fontSize="13">任务</text>
      {parsed.map((task) => (
        <g key={task.id}>
          {task.row % 2 === 0 && <rect x="1" y={y(task.row) - rowHeight / 2} width={width - 12}
            height={rowHeight} fill="var(--fill)" opacity=".58" />}
          <line x1="1" y1={y(task.row) + rowHeight / 2} x2={width - 12} y2={y(task.row) + rowHeight / 2} stroke="var(--line)" />
        </g>
      ))}
      {ticks.map((day) => (
        <g key={day} data-gantt-tick={isoDay(day)}>
          <line x1={x(day)} y1={35} x2={x(day)} y2={height - 18} stroke="var(--line)" />
          <text x={x(day) + 3} y="27" fill="var(--muted)" fontSize="10">
            <title>{isoDay(day)}</title>{compact ? isoDay(day).slice(5) : isoDay(day)}
          </text>
        </g>
      ))}
      <line x1={x(last)} y1={35} x2={x(last)} y2={height - 18} stroke="var(--line)" />
      {node.edges.map((edge) => {
        const before = tasks.get(edge.from)!, after = tasks.get(edge.to)!;
        const from = x(before.endDay), to = x(after.startDay);
        // 在任务条下缘和目标行上缘之间折线连接，重叠排期也按真实日期画。
        const lane = Math.min(width - 10, Math.max(from + 8, Math.min(to - 8, from + 14)));
        const startY = y(before.row) + 10, endY = y(after.row) - 4;
        return <path key={`${edge.from}/${edge.to}`} data-diagram-edge
          d={`M ${from} ${startY} H ${lane} V ${endY} H ${to}`}
          stroke="var(--muted)" fill="none" strokeWidth="1.3" strokeDasharray="4 3" markerEnd={`url(#${arrow})`} />;
      })}
      {parsed.map((task) => {
        const left = x(task.startDay), length = x(task.endDay) - left;
        const group = task.group && groups.get(task.group);
        return <g key={task.id} data-diagram-node={task.id}>
          <title>{[task.label, task.start + " 至 " + task.end, task.detail].filter(Boolean).join(" · ")}</title>
          <text x="10" y={y(task.row) + (group ? -1 : 4)} fill="var(--ink)" fontSize="13">{short(task.label, 22)}</text>
          {group && <text x="10" y={y(task.row) + 11} fill="var(--muted)" fontSize="9">{short(group, 28)}</text>}
          <rect data-gantt-band x={left} y={y(task.row) - 8} width={length} height="16" rx="8"
            fill={task.progress !== undefined ? "var(--data-primary)" : `url(#${arrow}-progress)`}
            opacity={task.progress !== undefined ? ".25" : ".91"} />
          {task.progress !== undefined && task.progress > 0 && <rect data-gantt-progress
            x={left} y={y(task.row) - 8} width={length * (task.progress / 100)}
            height="16" rx="8" fill={`url(#${arrow}-progress)`} />}
        </g>;
      })}
    </DiagramBody>
  );
}

const KeyNames: Record<NonNullable<DiagramAttribute["key"]>, string> = {
  primary: "PK", foreign: "FK", unique: "UQ",
};

/** 表格按输入顺序排版，关系通过列间空隙与行间空隙连接，不穿过实体正文。 */
export function EntityDiagram({ node, label }: { node: DiagramNode; label: string }) {
  const {figureRef, available} = useDiagramWidth();
  const material = useId();
  const relationship = node.nodes.length === 2 && node.edges.length === 1 && node.edges[0].from !== node.edges[0].to
    ? node.edges[0] : undefined;
  const fieldHeight = 23, head = 38, itemWidth = 218, gutter = 77, rowGap = 58;
  const compact = !!relationship && available < itemWidth * 2 + gutter + 32;
  const itemHeight = (item: DiagramNode["nodes"][number]) => head + fieldHeight * (item.attributes?.length ?? 0) + 5;
  const columns = Math.min(3, node.nodes.length);
  const rowHeight = Math.max(...node.nodes.map(itemHeight)) + 3;
  const rows = Math.ceil(node.nodes.length / columns);
  const marginX = relationship ? 16 : 57, marginY = relationship ? 16 : 57;
  const ordered = relationship
    ? [node.nodes.find(item => item.id === relationship.from)!, node.nodes.find(item => item.id === relationship.to)!]
    : node.nodes;
  const width = compact ? itemWidth + marginX * 2 : marginX * 2 + columns * itemWidth + (columns - 1) * gutter;
  const height = compact ? marginY * 2 + itemHeight(ordered[0]) + rowGap + itemHeight(ordered[1])
    : marginY * 2 + rows * rowHeight + (rows - 1) * rowGap;
  const entities = new Map(ordered.map((entity, index) => {
    const left = compact ? marginX : marginX + (index % columns) * (itemWidth + gutter);
    const top = compact ? marginY + (index ? itemHeight(ordered[0]) + rowGap : 0)
      : marginY + Math.floor(index / columns) * (rowHeight + rowGap);
    return [entity.id, { ...entity, left, top }] as const;
  }));
  return (
    <DiagramBody kind="er" label={label} width={width} height={height} figureRef={figureRef}
      transcript={<>
        <dl>{node.nodes.map((entity) => (
          <div key={entity.id}>
            <dt>{entity.label}</dt>
            <dd>{entity.detail && <p>{entity.detail}</p>}
              <ul>{entity.attributes?.map((column) => (
                <li key={column.name}>{[column.key && KeyNames[column.key], column.name, column.data_type].filter(Boolean).join(" · ")}</li>
              ))}</ul>
            </dd>
          </div>
        ))}</dl>
        {node.edges.length > 0 && <ol>{node.edges.map((edge, index) => <li key={index}>
          {entities.get(edge.from)?.label}（{edge.from_cardinality}） ↔ {entities.get(edge.to)?.label}（{edge.to_cardinality}）
          {edge.label ? ` · ${edge.label}` : ""}
        </li>)}</ol>}
      </>}>
      <defs><DiagramMaterials id={material} /></defs>
      {node.edges.map((edge, index) => {
        const origin = entities.get(edge.from)!, target = entities.get(edge.to)!;
        if (compact) {
          const x = origin.left + itemWidth / 2;
          const from = origin.top + itemHeight(origin), to = target.top;
          return <g key={index}>
            <path data-diagram-edge d={`M ${x} ${from} V ${to}`} fill="none" stroke="var(--muted)" strokeWidth="1.4" />
            <text data-er-cardinality="from" x={x - 8} y={from + 14} fontSize="11" textAnchor="end" fill="var(--ink)">{edge.from_cardinality}</text>
            <text data-er-cardinality="to" x={x - 8} y={to - 6} fontSize="11" textAnchor="end" fill="var(--ink)">{edge.to_cardinality}</text>
            {edge.label && <text x={x + 8} y={(from + to) / 2 + 4} fontSize="11" fill="var(--ink)">
              <title>{edge.label}</title>{short(edge.label, 15)}
            </text>}
          </g>;
        }
        const offset = relationship ? 0 : (index % 5 - 2) * 5;
        const sx = origin.left + itemWidth, tx = target.left;
        const sy = origin.top + head / 2 + offset, ty = target.top + head / 2 + offset;
        const adjacent = origin.top === target.top && sx < tx && tx - sx === gutter;
        const east = sx + 18 + (index % 4) * 4, west = tx - 18 - (index % 4) * 4;
        const lane = Math.min(height - 18, origin.top + rowHeight + 17 + (index % 6) * 5);
        const path = adjacent ? `M ${sx} ${sy} L ${tx} ${ty}`
          : `M ${sx} ${sy} H ${east} V ${lane} H ${west} V ${ty} H ${tx}`;
        return <g key={index}>
          <title>{[origin.label, edge.label, target.label, `${edge.from_cardinality} ↔ ${edge.to_cardinality}`].filter(Boolean).join(" · ")}</title>
          <path data-diagram-edge d={path} fill="none" stroke="var(--muted)" strokeWidth="1.4" strokeLinejoin="round" />
          <text data-er-cardinality="from" x={sx + 4} y={sy - 4} fontSize="11" fill="var(--ink)"
            paintOrder="stroke" stroke="var(--surface)" strokeWidth="4">{edge.from_cardinality}</text>
          <text data-er-cardinality="to" x={tx - 4} y={ty - 4} textAnchor="end" fontSize="11" fill="var(--ink)"
            paintOrder="stroke" stroke="var(--surface)" strokeWidth="4">{edge.to_cardinality}</text>
          {edge.label && <text x={adjacent ? (sx + tx) / 2 : (east + west) / 2} y={adjacent ? sy + 16 : lane - 5}
            textAnchor="middle" fontSize="11" fill="var(--ink)" paintOrder="stroke" stroke="var(--surface)" strokeWidth="4">
            {short(edge.label, adjacent ? 10 : 24)}
          </text>}
        </g>;
      })}
      {Array.from(entities.values()).map((entity) => (
        <g data-diagram-node={entity.id} key={entity.id}>
          <title>{[entity.label, entity.detail].filter(Boolean).join(" · ")}</title>
          <rect x={entity.left} y={entity.top} width={itemWidth} height={itemHeight(entity)}
            rx="8" fill={`url(#${material}-node)`} stroke="var(--yy-figure-outline, var(--line))" />
          <rect x={entity.left + 1} y={entity.top + 1} width={itemWidth - 2} height={head - 1} rx="8" fill={`url(#${material}-group)`} />
          <text x={entity.left + 12} y={entity.top + 25} fill="var(--ink)" fontSize="14" fontWeight="650">
            {short(entity.label, 26)}
          </text>
          {entity.attributes?.map((column, index) => {
            const top = entity.top + head + fieldHeight * index;
            return <g key={column.name} data-er-field={column.name}>
              <title>{[column.key && KeyNames[column.key], column.name, column.data_type].filter(Boolean).join(" · ")}</title>
              <line x1={entity.left + 1} y1={top} x2={entity.left + itemWidth - 1} y2={top} stroke="var(--line)" />
              {column.key && <g data-er-key={column.key}>
                <rect x={entity.left + 7} y={top + 4} width="25" height="15" rx="5"
                  fill={column.key === "primary" ? "var(--data-flow-iris)" : column.key === "foreign" ? "var(--data-flow-mint)" : "var(--data-flow-apricot)"} />
                <text x={entity.left + 19.5} y={top + 15} textAnchor="middle" fill="var(--ink)" fontSize="9" fontWeight="650">{KeyNames[column.key]}</text>
              </g>}
              <text x={entity.left + 37} y={top + 15} fill="var(--ink)" fontSize="12">{short(column.name, 16)}</text>
              {column.data_type && <text x={entity.left + itemWidth - 8} y={top + 15} textAnchor="end"
                fill="var(--muted)" fontSize="10">{short(column.data_type, 10)}</text>}
            </g>;
          })}
        </g>
      ))}
    </DiagramBody>
  );
}
