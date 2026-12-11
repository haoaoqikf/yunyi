// Adapted from shadcn/ui New York (Radix).
import * as Primitive from "@radix-ui/react-slider";

type Props = {
  min: number; max: number; value: number; step: number;
  label: string; valueText: string; change: (value: number) => void;
};

export function Slider({ min, max, value, step, label, valueText, change }: Props) {
  return <Primitive.Root data-slot="slider" className="ds-slider relative flex w-full touch-none items-center select-none"
    min={min} max={max} step={step} value={[value]} disabled={min === max}
    onValueChange={([next]) => change(next)}>
    <Primitive.Track data-slot="slider-track" className="relative grow overflow-hidden rounded-full bg-ui-line">
      <Primitive.Range data-slot="slider-range" className="absolute h-full bg-ui-accent" />
    </Primitive.Track>
    <Primitive.Thumb data-slot="slider-thumb" aria-label={label} aria-valuetext={valueText}
      className="block shrink-0 rounded-full border-solid border-ui-accent bg-ui-surface" />
  </Primitive.Root>;
}
