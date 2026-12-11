import { createContext, useContext } from "react";
import { ActionMenu } from "../design-system/components/ActionMenu";

export const DiagramProgress = createContext(false);

export const FigureActionsContext = createContext<{ show: () => void; key: string } | null>(null);

export const FigureTitleContext = createContext<string | undefined>(undefined);

export const FigurePreviewContext = createContext(false);
export const PanelPreviewContext = createContext(false);

export function FigureActions({ label, disclosure, open, toggle }: {
  label: string; disclosure: string; open: boolean; toggle: () => void;
}) {
  const expand = useContext(FigureActionsContext);
  return <div className="figure-tools">
    <ActionMenu label={label} actions={[{ id: "disclosure", label: disclosure, pressed: open, run: toggle }]} />
    {expand && <button className="figure-preview quiet" type="button" onClick={expand.show}
      data-preview-trigger={expand.key}>查看明细</button>}
  </div>;
}
