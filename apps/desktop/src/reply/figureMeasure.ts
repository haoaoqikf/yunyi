import type { ReplyComponent } from "../contracts/panel";
import { fullRow, textMeasure, stackMeasure, type Measure } from "../pageLayout";
import { panelMeasure } from "../contentMeasure";
import { hasLongBarLabels } from "../design-system/charts/horizontalBarLabels";
import { reportPlotSpace } from "../openui/figureAnchors";

export function figureMeasure(part?: ReplyComponent): Measure {
  if (!part) return fullRow;
  const node = part.layout;
  const density = reportPlotSpace(node);
  if (node.type === "chart" && node.horizontal && hasLongBarLabels(node.categories ?? [])) return fullRow;
  const measure=panelMeasure(node,density,reportPlotSpace);
  if (!part.note || measure===fullRow) return measure;
  const combined=stackMeasure([measure,textMeasure(part.note)]);
  return {...combined,max:measure.max};
}
