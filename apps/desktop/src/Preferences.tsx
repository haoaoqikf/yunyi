import type { SettingsData } from "./contracts/provider";
import { mobileClient, unlinkMobile } from "./clientHost";
import { Button } from "./design-system/components/Button";
import { useEffect, useRef } from "react";
import { Select } from "./design-system/components/FormControls";
import { Icon } from "./design-system/icons/Icon";
import type { Appearance } from "./appearance";
import { Settings } from "./Settings";

interface Props {
  open: boolean;
  appearance: Appearance;
  changeAppearance: (appearance: Appearance) => void;
  settings: SettingsData | null;
  refresh: () => Promise<void>;
  settingsReadFailed?: boolean;
  /** 本地核心不可用时仍显示上次读到的模型配置与重试入口。 */
  connection: "starting" | "ready" | "offline";
  retry: () => void;
  onClose: () => void;
}

export default function Preferences(props: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  const retryWasPressed = useRef(false);
  const offline = props.connection !== "ready";
  const connecting = props.connection === "starting";
  useEffect(() => {
    if (props.open) title.current?.focus({ preventScroll: true });
  }, [props.open]);
  useEffect(() => {
    if (!props.open) retryWasPressed.current = false;
    if (offline || !retryWasPressed.current) return;
    retryWasPressed.current = false;
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, [offline, props.open]);

  return (
    <main
      className="panel-view"
      id="preferences"
      aria-label="设置"
      hidden={!props.open}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
        // This keystroke belongs to settings, not the parked reader or workspace.
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      <div className="preferences-inner">
        <header className="preferences-heading">
          <h1 ref={title} tabIndex={-1}>设置</h1>
          <p>调整外观，管理问答模型。</p>
        </header>
        {offline && (
          <p className="notice">
            <span role="status">{connecting ? "正在连接本地核心…" : props.settings ? "本地核心未连接，显示的是上次读取的模型配置。" : "本地核心未连接。"}</span>
            <Button className="settings-reconnect"
              aria-disabled={connecting}
              onClick={() => {
                if (connecting) return;
                retryWasPressed.current = true;
                props.retry();
              }}>
              重新连接
            </Button>
          </p>
        )}
        {!offline && props.settingsReadFailed && (
          <p className="notice">
            <span role="status">{props.settings ? "模型配置读取失败，当前显示上次读取的配置。" : "模型配置读取失败。"}</span>
            <Button className="settings-reconnect" onClick={() => void props.refresh().catch(() => {})}>
              重新读取模型配置
            </Button>
          </p>
        )}
        <label className="appearance">
          <span className="setting-glyph"><Icon name="appearance" size="toolbar" /></span>
          <span>外观</span>
          <Select tone="soft"
            value={props.appearance}
            onChange={(event) =>
              props.changeAppearance(event.target.value as Appearance)
            }
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </Select>
        </label>
        {(import.meta.env.MODE === "android" || mobileClient()) ? <section className="mobile-device-settings">
          <p>模型配置和高风险操作授权在电脑管理。</p>
          <Button onClick={()=>void unlinkMobile().then(result=>{if(!result.revoked) alert("电脑暂不可达，请稍后在电脑的移动端管理中撤销此设备。");location.reload();})}>解除设备连接</Button>
        </section> : props.settings ? (
          <Settings data={props.settings} refresh={props.refresh} disabled={offline || props.settingsReadFailed} />
        ) : !props.settingsReadFailed || offline ? (
          <p className="setting-hint">
            {offline
              ? "还没有读取到模型配置，重新连接后再试。"
              : "正在读取模型配置…"}
          </p>
        ) : null}
      </div>
    </main>
  );
}
