export function subscribeAppearance(update: () => void) {
  const queries = ["(prefers-color-scheme: dark)", "(forced-colors: active)"].map((query) => window.matchMedia?.(query));
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-appearance"],
  });
  queries.forEach((query) => query?.addEventListener?.("change", update));
  return () => {
    observer.disconnect();
    queries.forEach((query) => query?.removeEventListener?.("change", update));
  };
}
