import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ResultArrangement } from "./ResultBlocks";
import { Button } from "./Button";
import "./content-comparison.css";

/** Content owns its secondary view. Neither region is a global pane. */
export function ContentComparison({ children, detail, detailVisible, detailLabel, onClose, selection, revealDetail, arrangement = "compare" }: {
  children: ReactNode; detail: ReactNode; detailVisible: boolean; detailLabel: string;
  onClose?: () => void; selection?: string; revealDetail?: number; arrangement?: ResultArrangement;
}) {
  const [tab, setTab] = useState<"main" | "detail">("main");
  const [loadedDetail, setLoadedDetail] = useState(detailVisible);
  const prior = useRef({open: false, selection, revealDetail});
  useLayoutEffect(() => {
    if (!detailVisible) setTab("main");
    else {
      setLoadedDetail(true);
      if (!prior.current.open || prior.current.selection !== selection || prior.current.revealDetail !== revealDetail) setTab("detail");
    }
    prior.current = {open: detailVisible, selection, revealDetail};
  }, [detailVisible, selection, revealDetail]);
  const mainToggle = useRef<HTMLButtonElement>(null);
  const detailToggle = useRef<HTMLButtonElement>(null);
  const select = (value: "main" | "detail") => {
    setTab(value);
    (value === "main" ? mainToggle : detailToggle).current?.focus({preventScroll: true});
  };
  return <div className="content-comparison" data-detail={detailVisible || undefined} data-current={tab} data-arrangement={arrangement}>
    {detailVisible && arrangement === "compare" && <div className="content-compare-switch" role="group" aria-label="查看内容">
      <Button ref={mainToggle} variant="quiet" aria-pressed={tab === "main"} onClick={() => select("main")}>分析结果</Button>
      <Button ref={detailToggle} variant="quiet" aria-pressed={tab === "detail"} onClick={() => select("detail")}>{detailLabel}</Button>
    </div>}
    <div className="content-compare-grid">
      <div className="content-compare-primary">{children}</div>
      <section hidden={!detailVisible} className="content-compare-detail" aria-label={detailLabel}>
        {onClose && <div className="content-compare-detail-head">
          <Button variant="quiet" onClick={onClose}>收起{detailLabel}</Button>
        </div>}
        {(detailVisible || loadedDetail) && detail}
      </section>
    </div>
  </div>;
}
