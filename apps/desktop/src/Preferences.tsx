import { useEffect, useRef } from "react";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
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
        <Button ref={back} variant="quiet" className="back" onClick={props.onClose}>
          <Icon name="back" size="toolbar" />
          返回对话
        </Button>
        <header className="preferences-heading">
          <h1>设置</h1>
          <p>调整外观，管理云仪使用的问答模型。</p>
        </header>
        {props.offline && (
          <p className="notice" role="status">
            本地核心未连接，显示的是上次读取的模型配置。
            <button className="quiet" onClick={props.retry}>
              重新连接
            </button>
          </p>
        )}
        <label className="appearance">
          <span className="setting-glyph"><Icon name="appearance" size="toolbar" /></span>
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
