import { ArrowUp, Cloud, Ellipsis, ImagePlus, Settings2, X } from "lucide-react";

const glyphs = { up: ArrowUp, cloud: Cloud, more: Ellipsis, addImage: ImagePlus, settings: Settings2, close: X };
const sizes = { tiny: 12, brand: 15, toolbar: 17, action: 18 } as const;
export type IconName = keyof typeof glyphs;

/** 默认继承前景色；图标按钮将名称挂在按钮上，不让图标重复朗读。 */
export function Icon({ name, size = "action" }: { name: IconName; size?: keyof typeof sizes }) {
  const Glyph = glyphs[name];
  return <Glyph size={sizes[size]} aria-hidden="true" focusable="false" />;
}
