// jsdom has no layout. Provide only text metrics so non-visual app tests can
// mount the official SVG chart; Playwright owns drawing and pointer assertions.
if (typeof HTMLCanvasElement !== "undefined") {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 7 }) }),
  });
}
if (typeof ResizeObserver === "undefined" && typeof document !== "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
