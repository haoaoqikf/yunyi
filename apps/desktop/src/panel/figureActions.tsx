import { createContext, useContext } from "react";
import { ActionMenu } from "../design-system/components/ActionMenu";
import { Button } from "../design-system/components/Button";
import { Hint } from "../design-system/components/Hint";
import { Icon } from "../design-system/icons/Icon";

export const DiagramProgress = createContext(false);

export const FigureActionsContext = createContext<{ show: () => void; key: string; label: string } | null>(null);

export const FigureTitleContext = createContext<string | undefined>(undefined);

export const SharedFigureLegendContext = createContext(false);

export const FigureInsightContext = createContext<string | undefined>(undefined);

export function FigureInsight() {
  const insight = useContext(FigureInsightContext);
  return insight ? <p className="reply-figure-insight" data-message-copy-body>{insight}</p> : null;
}

export const FigurePreviewContext = createContext(false);
export const PanelPreviewContext = createContext(false);

export function FigureActions({ label, disclosure, open, toggle }: {
  label: string; disclosure: string; open: boolean; toggle: () => void;
}) {
  const expand = useContext(FigureActionsContext);
  return <div className="figure-tools">
    {expand && <Hint label={expand.label}>
      <Button variant="bare" className="figure-action" aria-label={expand.label} onClick={expand.show}
        data-preview-trigger={expand.key}><Icon name="expand" size="small" /></Button>
    </Hint>}
    <ActionMenu label={label} actions={[{ id: "disclosure", label: disclosure, pressed: open, run: toggle }]} />
  </div>;
}
