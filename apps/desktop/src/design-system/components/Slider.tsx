import { useLayoutEffect, useRef } from "react";
import { Slider as OpenUISlider } from "@openuidev/react-ui/Slider";
import "@openuidev/react-ui/styles/slider.css";
import { OpenUITheme } from "../OpenUITheme";

type Props = {
  min: number;
  max: number;
  value: number;
  step: number;
  label: string;
  valueText: string;
  change: (value: number) => void;
};

/** 视觉与滑动行为由 OpenUI 提供；业务保有数字与中文单位。 */
export function Slider({ min, max, value, step, label, valueText, change }: Props) {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    // OpenUI 0.20.3 forwards props to the slider root, but the Radix thumb is
    // the element with role=slider. Keep its accessible name and units there.
    const control = root.current?.querySelector('[role="slider"]');
    control?.setAttribute("aria-label", label);
    control?.setAttribute("aria-valuetext", valueText);
  }, [label, valueText]);
  return <div className="ds-slider" data-yunyi-openui-theme>
    <OpenUITheme>
      <OpenUISlider ref={root} variant="continuous" min={min} max={max} step={step}
        value={[value]} disabled={min === max} onValueChange={([next]) => change(next)} />
    </OpenUITheme>
  </div>;
}
