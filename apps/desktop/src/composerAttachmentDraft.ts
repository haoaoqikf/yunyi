export type AttachmentReminder = {
  kind: "image" | "analysis";
  name: string;
  size: number;
};

const key = "yunyi:composer-attachment-names";

export function readAttachmentReminders(storage: Storage): AttachmentReminder[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.slice(0, 12).flatMap((entry: unknown) => {
      if (!entry || typeof entry !== "object") return [];
      const {kind, name, size} = entry as Record<string, unknown>;
      return (kind === "image" || kind === "analysis") && typeof name === "string"
        && name.length > 0 && name.length <= 255 && typeof size === "number"
        && Number.isSafeInteger(size) && size >= 0 && size <= 12 * 1024 * 1024
        ? [{kind, name, size}] : [];
    });
  } catch {
    return [];
  }
}

export function writeAttachmentReminders(storage: Storage, files: readonly AttachmentReminder[]): void {
  // Only the information needed to ask the user to reselect is stored. Never
  // persist file bytes, image previews, absolute paths, or native handles.
  try {
    if (files.length) storage.setItem(key, JSON.stringify(files.map(({kind, name, size}) => ({kind, name, size}))));
    else storage.removeItem(key);
  } catch { /* an unavailable store must not prevent use of the composer */ }
}

export function resolveAttachmentReminders<T extends AttachmentReminder>(
  missing: readonly T[], reselected: readonly AttachmentReminder[],
): T[] {
  const remaining = [...missing];
  for (const file of reselected) {
    const index = remaining.findIndex(({kind, name, size}) =>
      file.kind === kind && file.name === name && file.size === size);
    if (index >= 0) remaining.splice(index, 1);
  }
  return remaining;
}
