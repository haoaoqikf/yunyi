import { ArrowUp, ChevronLeft, Cloud, Ellipsis, ImagePlus, Maximize2, Minimize2, Settings2, SunMoon, X } from "lucide-react";

const glyphs = { up: ArrowUp, cloud: Cloud, more: Ellipsis, addImage: ImagePlus, settings: Settings2, close: X, back: ChevronLeft, appearance: SunMoon, expand: Maximize2, collapse: Minimize2 };
const sizes = { tiny: 12, brand: 15, toolbar: 17, action: 18 } as const;
export type IconName = keyof typeof glyphs;

/** 默认继承前景色；图标按钮将名称挂在按钮上，不让图标重复朗读。 */
export function Icon({ name, size = "action" }: { name: IconName; size?: keyof typeof sizes }) {
  const Glyph = glyphs[name];
  return <Glyph size={sizes[size]} strokeWidth={1.65} aria-hidden="true" focusable="false" />;
}
