import { useEffect, useRef } from "react";
import { ChevronLeft, SunMoon } from "lucide-react";
import type { Appearance } from "./appearance";
import type { SettingsData } from "./client";
import { Settings } from "./Settings";

interface Props {
  open: boolean;
  appearance: Appearance;
  changeAppearance: (appearance: Appearance) => void;
  settings: SettingsData | null;
  refresh: () => Promise<void>;
  /** 本地核心不可用时仍显示上次读到的模型配置与重试入口。 */
  offline: boolean;
  retry: () => void;
  onClose: () => void;
}

export default function Preferences(props: Props) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.open) back.current?.focus();
  }, [props.open]);

  return (
    <main
      className="panel-view"
      id="preferences"
      aria-label="设置"
      hidden={!props.open}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose();
      }}
    >
      <div className="preferences-inner">
        <button ref={back} className="quiet back" onClick={props.onClose}>
          <ChevronLeft size={17} />
          返回对话
        </button>
        <h1>设置</h1>
        {props.offline && (
          <p className="notice" role="status">
            本地核心未连接，显示的是上次读取的模型配置。
            <button className="quiet" onClick={props.retry}>
              重新连接
            </button>
          </p>
        )}
        <label className="appearance">
          <SunMoon size={17} aria-hidden="true" />
          <span>外观</span>
          <select
            value={props.appearance}
            onChange={(event) =>
              props.changeAppearance(event.target.value as Appearance)
            }
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        {props.settings ? (
          <Settings
            data={props.settings}
            refresh={props.refresh}
            disabled={props.offline}
          />
        ) : (
          <p className="setting-hint">
            {props.offline
              ? "还没有读取到模型配置，重新连接后再试。"
              : "正在读取模型配置…"}
          </p>
        )}
      </div>
    </main>
  );
}
