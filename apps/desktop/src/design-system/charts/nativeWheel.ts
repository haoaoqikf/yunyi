/** Adapt wheel listeners on a figure that leaves scrolling to its containing view. */
export function keepWheelPassive(scope: HTMLElement, target: EventTarget = scope) {
  const previous = Object.getOwnPropertyDescriptor(target, "addEventListener");
  const add = target.addEventListener;
  target.addEventListener = function (this: EventTarget, type, listener, options) {
    if ((type === "wheel" || type === "mousewheel") && this instanceof Node && scope.contains(this)) {
      options = typeof options === "boolean"
        ? { capture: options, passive: true }
        : { ...options, passive: true };
    }
    add.call(this, type, listener, options);
  };
  return () => {
    if (previous) Object.defineProperty(target, "addEventListener", previous);
    else Reflect.deleteProperty(target, "addEventListener");
  };
}
