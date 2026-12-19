import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { PanelNode } from "../client";
import { PanelPreviewContext } from "./figureActions";
import "./matrix.css";

export function MatrixView({node}: {node: Extract<PanelNode, {type: "matrix"}>}) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const preview = useContext(PanelPreviewContext);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const label = node.title || "坐标矩阵";
  const minimum = node.columns * 35 - 3;
  const fits = width >= minimum;
  const entries = Array.from({length: node.rows}, () => new Map<number, {label: string; category?: string}>());
  for (const [row, column, label, category] of node.cells) entries[row - 1]?.set(column, {label, category});
  const groups = [...new Set(node.cells.flatMap(cell => cell[3] ? [cell[3]] : []))];
  const categoryIndices = new Map(groups.map((group, index) => [group, index]));
  const showCategoryCodes = groups.length > 4;
  const categoryCode = (index: number) => showCategoryCodes
    ? <span aria-hidden="true" className="matrix-category-code" data-code={index + 1} /> : null;
  return <div ref={frame} className="matrix-frame">
    {!fits && !preview ? <p className="matrix-summary">{node.rows} 行 × {node.columns} 列 · 打开预览查看完整布局</p> :
      <>
        <div className="matrix-meta">
          <span>{node.rows} 行 × {node.columns} 列</span>
          <span>{node.cells.length} 个填充项{groups.length ? ` · ${groups.length} 个分类` : ""}</span>
        </div>
        <div className="matrix-scroll" tabIndex={fits ? undefined : 0} role="region" aria-label={label}>
          <table className="coordinate-matrix" aria-label={label}
            style={{"--matrix-width": `${minimum}px`} as CSSProperties}>
            <tbody>{entries.map((row, r) => <tr key={r}>{Array.from({length: node.columns}, (_, c) => {
              const cell = row.get(c + 1);
              const category = cell?.category ? categoryIndices.get(cell.category) : undefined;
              return <td key={c} data-filled={cell ? "" : undefined}
                data-tone={category === undefined ? undefined : category % 4}
                aria-label={cell ? `${cell.label}${cell.category ? " · " + cell.category : ""}` : undefined}
                title={cell?.category}>{cell?.label}{category !== undefined && categoryCode(category)}</td>;
            })}</tr>)}</tbody>
          </table>
        </div>
        {groups.length > 0 && <ul className="matrix-legend" aria-label="分类">
          {groups.map((group, i) => <li key={group} data-tone={i % 4}>{categoryCode(i)}{group}</li>)}
        </ul>}
      </>}
  </div>;
}
