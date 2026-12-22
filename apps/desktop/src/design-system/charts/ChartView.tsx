import { useEffect, useLayoutEffect, useRef } from "react";
import { init, use, type ECElementEvent, type EChartsCoreOption, type EChartsType } from "echarts/core";
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";
import { keepWheelPassive } from "./nativeWheel";

use([CanvasRenderer, SVGRenderer]);


type Props = {
  options: EChartsCoreOption;
  onPointClick?: (event: ECElementEvent) => void;
  label?: string;
  renderer?: "canvas" | "svg";
  cartesianFrame?: "plain" | "legend";
  onWidth?: (width: number) => void;
  minHeight?: number;
};

function createPlot(container: HTMLDivElement, renderer: Props["renderer"]) {
  // ECharts creates the event target and binds its listeners synchronously in init.
  const restore = keepWheelPassive(container, EventTarget.prototype);
  try {
    return init(container, undefined, { renderer });
  } finally {
    restore();
  }
}

/** 一个容器只创建一次实例；主题、增量和数据更新不更换画布。 */
export function ChartView({ options, label, onPointClick, renderer = "canvas", cartesianFrame, onWidth, minHeight }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<EChartsType | null>(null);
  const onClick = useRef(onPointClick);
  useLayoutEffect(() => { onClick.current = onPointClick; }, [onPointClick]);

  useEffect(() => {
    if (!container.current) return;
    const plot = createPlot(container.current, renderer);
    instance.current = plot;
    plot.on("click", (event) => onClick.current?.(event));
    const measure = () => {
      plot.resize();
      const width = container.current?.clientWidth;
      if (width) onWidth?.(width);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      plot.dispose();
      instance.current = null;
    };
  }, [renderer, onWidth]);

  useEffect(() => {
    instance.current?.setOption(options, { notMerge: true });
  }, [options]);

  return <div ref={container} className="plot" style={minHeight === undefined ? undefined : {minHeight}} data-cartesian-frame={cartesianFrame} role={label ? "img" : undefined} aria-label={label} />;
}
