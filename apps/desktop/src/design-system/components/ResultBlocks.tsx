import type { ReactNode } from "react";
import "./result-blocks.css";

export type ResultArrangement = "flow" | "compare";
export type ResultBlock = { key: string; content: ReactNode };

// Rearrange the same mounted blocks; existing paint/selection state has
// the same component owner in either layout.
export function ResultBlocks({ arrangement, blocks }: {arrangement: ResultArrangement; blocks: ResultBlock[]}) {
  return <div className="result-blocks" data-result-arrangement={arrangement}>
    <div className="result-block-grid" data-can-compare={blocks.length === 2 || undefined}>
      {blocks.map(({ key, content }) => <div key={key} className="result-block" data-result-block={key}>{content}</div>)}
    </div>
  </div>;
}
