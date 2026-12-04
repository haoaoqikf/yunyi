import type { ComponentPropsWithRef, CSSProperties } from "react";

type Props = Omit<ComponentPropsWithRef<"input">, "className" | "type" | "min" | "max" | "value"> & {
  min: number;
  max: number;
  value: number;
};

/** 保留原生键盘/高对比度交互，调用方拥有数值、单位和格式。 */
export function Slider({ min, max, value, style, ...props }: Props) {
  const fill = Math.min(100, Math.max(0, ((value - min) / (max - min || 1)) * 100));
  return <input {...props} className="ds-slider" type="range" min={min} max={max} value={value}
    style={{ ...style, "--slider-fill": fill + "%" } as CSSProperties} />;
}
