import { createContext, useContext } from "react";
import { ActionMenu } from "../design-system/components/ActionMenu";

export const FigureAnnotationContext = createContext<import("../openui/figureAnchors").FigureAnnotation | undefined>(undefined);

export const DiagramProgress = createContext(false);

export const FigureActionsContext = createContext<{ show: (trigger: HTMLButtonElement | null) => void; key: string; label: string } | null>(null);

export const FigureTitleContext = createContext<string | undefined>(undefined);

export const SharedFigureLegendContext = createContext(false);
export const SharedFigureSeriesContext = createContext<string | undefined>(undefined);
export const SharedFigureScaleContext = createContext<import("../answerComposition").FigureScale | undefined>(undefined);

export const FigureInsightContext = createContext<string | undefined>(undefined);

export function FigureInsight() {
  const insight = useContext(FigureInsightContext);
  return insight ? <p className="reply-figure-insight" data-message-copy-body>{insight}</p> : null;
}

export const FigurePreviewContext = createContext(false);
export const PanelPreviewContext = createContext(false);

export function FigureActions({ label, disclosure, open, toggle, copy }: {
  label: string; disclosure: string; open: boolean; toggle: () => void;
  copy?: {run: () => void; status: string};
}) {
  const expand = useContext(FigureActionsContext);
  return <div className="figure-tools">
    {copy && <span aria-live="polite" className={copy.status ? "figure-action-status" : "sr-only"}>{copy.status}</span>}
    <ActionMenu label={label} previewKey={expand?.key} actions={[
      ...(expand ? [{id:"expand", label:expand.label, run:expand.show, transferFocus:true}] : []),
      {id:"disclosure", label:disclosure, pressed:open, run:toggle},
      ...(copy ? [{id:"copy-data", label:"复制数据", run:copy.run}] : []),
    ]} />
  </div>;
}
