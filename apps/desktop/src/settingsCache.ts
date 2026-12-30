import type { SettingsData } from "./contracts/provider";

const key = "yunyi.settings";

/** 核心不可用时仍能显示上次读到的模型配置，它是唯一的常驻配置入口。 */
export function readCachedSettings(): SettingsData | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value && Array.isArray(value.providers) ? value : null;
  } catch {
    return null;
  }
}

export function saveCachedSettings(data: SettingsData) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // 本次会话仍使用内存中的设置。
  }
}
