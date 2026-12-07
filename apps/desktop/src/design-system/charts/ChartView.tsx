import { useEffect, useLayoutEffect, useRef } from "react";
import { init, use, type ECElementEvent, type EChartsCoreOption, type EChartsType } from "echarts/core";
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";

use([CanvasRenderer, SVGRenderer]);


type Props = {
  options: EChartsCoreOption;
  onPointClick?: (event: ECElementEvent) => void;
  label?: string;
  renderer?: "canvas" | "svg";
  cartesianFrame?: "plain" | "legend";
};

/** 一个容器只创建一次实例；主题、增量和数据更新不更换画布。 */
export function ChartView({ options, label, onPointClick, renderer = "canvas", cartesianFrame }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const onClick = useRef(onPointClick);
  useLayoutEffect(() => { onClick.current = onPointClick; }, [onPointClick]);

  useEffect(() => {
    if (!container.current) return;
    const plot = init(container.current, undefined, { renderer });
    instance.current = plot;
    plot.on("click", (event) => onClick.current?.(event));
    const resize = new ResizeObserver(() => plot.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      plot.dispose();
      instance.current = null;
    };
  }, [renderer]);

  useEffect(() => {
    instance.current?.setOption(options, { notMerge: true });
  }, [options]);

  return <div ref={container} className="plot" data-cartesian-frame={cartesianFrame} role={label ? "img" : undefined} aria-label={label} />;
}
