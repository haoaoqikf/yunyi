import type { Surface } from "./client";

/**
 * 事件只更新已知实例：未知标识直接丢弃。
 * 集合由整页读取决定，事件只负责取值，避免把翻走的实例「吸」回当前屏幕。
 */
export function mergeSurface(list: Surface[], next: Surface): Surface[] {
  const current = list.find((item) => item.id === next.id);
  if (!current || next.revision < current.revision) return list;
  return list.map((item) => (item.id === next.id ? next : item));
}

/** 整页快照决定实例集合；同一实例取版本较高的内容，避免乱序覆盖。 */
export function mergeSnapshot(current: Surface[], page: Surface[]): Surface[] {
  const known = new Map(current.map((item) => [item.id, item]));
  return page.map((item) => {
    const previous = known.get(item.id);
    return previous && previous.revision > item.revision ? previous : item;
  });
}
