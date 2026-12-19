import { ArrowRight, ArrowUp, Check, CircleCheck, CircleHelp, ChevronDown, ChevronLeft, Copy, Ellipsis, FileText, ImagePlus, History, Inbox, ListChecks, Maximize2, Minimize2, Plus, Settings, SunMoon, TriangleAlert, X } from "lucide-react";

const glyphs = { forward: ArrowRight, down: ChevronDown, up: ArrowUp, check: Check, copy: Copy, help: CircleHelp, more: Ellipsis, add: Plus, addImage: ImagePlus, settings: Settings, close: X, inbox: Inbox, tasks: ListChecks, history: History, file: FileText, back: ChevronLeft, appearance: SunMoon, expand: Maximize2, collapse: Minimize2, positive: CircleCheck, warning: TriangleAlert };
const sizes = { tiny: 12, small: 15, toolbar: 20, action: 20 } as const;
export type IconName = keyof typeof glyphs;

/** 默认继承前景色；图标按钮将名称挂在按钮上，不让图标重复朗读。 */
export function Icon({ name, size = "action" }: { name: IconName; size?: keyof typeof sizes }) {
  const Glyph = glyphs[name];
  return <Glyph size={sizes[size]} strokeWidth={1.5} aria-hidden="true" focusable="false" />;
}
