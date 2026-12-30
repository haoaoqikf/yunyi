import type { SettingsData } from "../contracts/provider";
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "../client";
import { readCachedSettings, saveCachedSettings } from "../settingsCache";
import { readAppearance, saveAppearance, type Appearance } from "../appearance";

export function useSettings(open: boolean, online: boolean) {
  const [settings, setSettings] = useState<SettingsData | null>(
    readCachedSettings,
  );
  const [settingsReadFailed, setSettingsReadFailed] = useState(false);
  const settingsRequest = useRef(0);
  const [appearance, setAppearance] = useState(readAppearance);
  const readSettings = useCallback(async () => {
    const request = ++settingsRequest.current;
    setSettingsReadFailed(false);
    try {
      const value = await call<SettingsData>("settings");
      if (request !== settingsRequest.current) return;
      saveCachedSettings(value);
      setSettings(value);
    } catch (error) {
      if (request === settingsRequest.current) setSettingsReadFailed(true);
      throw error;
    }
  }, []);
  useEffect(() => {
    if (open && online)
      void readSettings().catch(() => {});
  }, [online, open, readSettings]);
  function changeAppearance(next: Appearance) {
    saveAppearance(next);
    setAppearance(next);
  }

  return { appearance, changeAppearance, settings, refresh: readSettings, settingsReadFailed };
}
