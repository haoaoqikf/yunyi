import { useEffect, useRef } from "react";
import { ChevronLeft, SunMoon } from "lucide-react";
import type { Appearance } from "./appearance";
import { call, type SettingsData, type TimelineData } from "./client";
import { MemoryPanel } from "./MemoryPanel";
import { Settings } from "./Settings";

interface Props {
  open: boolean;
  appearance: Appearance;
  changeAppearance: (appearance: Appearance) => void;
  settings: SettingsData | null;
  refresh: () => Promise<void>;
  timeline: TimelineData;
  item: string | null;
  selectItem: (item: string, message: number | null) => void;
  locate: (message: number) => void;
  onClose: () => void;
  run: (action: () => Promise<unknown>) => void;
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
        {props.settings && (
          <>
            <Settings data={props.settings} refresh={props.refresh} />
            <details className="setting-group">
              <summary>记忆与记录</summary>
              <MemoryPanel
                memories={props.timeline.memories}
                item={props.item}
                run={props.run}
                locate={props.locate}
              />
            </details>
            <details className="setting-group">
              <summary>关注事项</summary>
              {props.timeline.items.length ? (
                <>
                  <button onClick={() => props.run(() => call("github.poll"))}>
                    立即采集
                  </button>
                  <ul className="followed">
                    {props.timeline.items.map((item) => (
                      <li key={item.id}>
                        <button
                          onClick={() =>
                            props.selectItem(item.id, item.last_message)
                          }
                        >
                          {item.id}
                        </button>
                        <small>{item.state}</small>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p>可以在对话中说「关注 #42，等待评审」。</p>
              )}
            </details>
          </>
        )}
      </div>
    </main>
  );
}
