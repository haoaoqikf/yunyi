import { createContext, useContext } from "react";
import { ActionDisclosure } from "../design-system/components/ActionDisclosure";

export const DiagramProgress = createContext(false);

export const FigureActionsContext = createContext<(() => void) | null>(null);
export const FigureTitleContext = createContext<string | undefined>(undefined);

export const FigureChromeTitleContext = createContext<string | undefined>(undefined);

export function FigureActions({ label, disclosure, open, toggle }: {
  label: string; disclosure: string; open: boolean; toggle: () => void;
}) {
  const expand = useContext(FigureActionsContext);
  return <ActionDisclosure label={label} actions={[
    { id: "disclosure", label: disclosure, pressed: open, run: toggle },
    ...(expand ? [{ id: "expand", label: "在右侧打开", run: expand }] : []),
  ]} />;
}
