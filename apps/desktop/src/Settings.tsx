import { useState } from "react";
import {
  call,
  errorText,
  type Api,
  type Provider,
  type SettingsData,
} from "./client";

interface Draft {
  id?: string;
  name: string;
  api: Api;
  base_url: string;
  models: string;
  has_key: boolean;
}
const blank: Draft = {
  name: "",
  api: "anthropic",
  base_url: "https://api.anthropic.com",
  models: "",
  has_key: false,
};

function formatModels(models: Provider["models"]) {
  return models.map(({ id, context_window }) => `${id} ${context_window}`).join("\n");
}

/** 唯一的常驻配置界面：模型配置是对话能力的前置条件，其余配置由对话完成。 */
export function Settings({
  data,
  refresh,
  disabled = false,
}: {
  data: SettingsData;
  refresh: () => Promise<void>;
  disabled?: boolean;
}) {
  const [draft, set] = useState<Draft>(blank);
  const [key, setKey] = useState("");
  const [remove, setRemove] = useState(false);
  const [importing, setImport] = useState(false);
  const [copy, setCopy] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState<Record<string, string>>({});
  function edit(p?: Provider) {
    set(p ? { ...p, models: formatModels(p.models) } : blank);
    setKey("");
    setRemove(false);
    setImport(false);
    setCopy(false);
  }
  async function run(action: () => Promise<void>, note = "已保存") {
    setBusy(true);
    setStatus("");
    try {
      await action();
      await refresh();
      setStatus(note);
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    setBusy(true);
    try {
      const p = await call<Omit<Provider, "id"> & { warning: string }>(
        "provider.preview",
      );
      edit();
      set({ ...p, models: formatModels(p.models) });
      setImport(true);
      setStatus(p.warning);
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings">
      <h2>设置</h2>
      <p role="status" className="notice">
        {status}
      </p>
      <fieldset disabled={busy || disabled}>
        <legend>问答供应商</legend>
        {data.providers.map((p) => {
          const selected =
            model[p.id] ??
            (data.default?.id === p.id ? data.default.model : p.models[0]?.id);
          return (
            <div className="provider" key={p.id}>
              <strong>{p.name}</strong>
              <small>{p.has_key ? "已配置密钥" : "待配置密钥"}</small>
              <select
                aria-label={p.name + " 模型"}
                value={selected}
                onChange={(e) => setModel({ ...model, [p.id]: e.target.value })}
              >
                {p.models.map((m) => (
                  <option key={m.id}>{m.id}</option>
                ))}
              </select>
              <button
                onClick={() =>
                  run(async () => {
                    await call("provider.test", { id: p.id, model: selected });
                  }, "连接成功")
                }
              >
                测试连接
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    await call("provider.select", {
                      id: p.id,
                      model: selected,
                    });
                  })
                }
              >
                {data.default?.id === p.id && data.default.model === selected
                  ? "当前默认"
                  : "设为默认"}
              </button>
              <button onClick={() => edit(p)}>编辑</button>
              <button
                onClick={() =>
                  run(async () => {
                    await call("provider.delete", { id: p.id });
                    edit();
                  }, "已删除供应商")
                }
              >
                删除
              </button>
            </div>
          );
        })}
        <div className="actions">
          <button onClick={() => edit()}>新增供应商</button>
          <button onClick={preview}>从 Claude Code 导入</button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const { name, api, base_url } = draft;
              const config = {
                name,
                api,
                base_url,
                models: draft.models
                  .split(/[\n,，]/)
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((line) => {
                    const [id, window] = line.split(/\s+/);
                    return { id, context_window: window === undefined ? 262144 : Number(window) };
                  }),
              };
              await call("provider.save", {
                config,
                id: draft.id,
                key: remove ? "" : key || undefined,
                copy_key: importing && copy,
              });
              edit();
            });
          }}
        >
          <label>
            显示名称
            <input
              required
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            接口类型
            <select
              value={draft.api}
              onChange={(e) =>
                set({
                  ...draft,
                  api: e.target.value as Api,
                  base_url:
                    e.target.value === "openai"
                      ? "https://api.openai.com/v1"
                      : "https://api.anthropic.com",
                })
              }
            >
              <option value="anthropic">Anthropic Messages</option>
              <option value="openai">OpenAI Chat Completions</option>
            </select>
          </label>
          <label>
            API 地址
            <input
              type="url"
              required
              value={draft.base_url}
              onChange={(e) => set({ ...draft, base_url: e.target.value })}
            />
          </label>
          <label>
            模型 ID 和上下文容量（每行一个，空格分隔，默认 262144 Token）
            <textarea
              required
              value={draft.models}
              onChange={(e) => set({ ...draft, models: e.target.value })}
            />
          </label>
          <label>
            API 密钥
            <input
              type="password"
              autoComplete="new-password"
              disabled={copy || remove}
              value={key}
              placeholder={
                draft.id && draft.has_key ? "已配置，留空保留" : "待配置"
              }
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          {draft.id && draft.has_key && (
            <label>
              <input
                type="checkbox"
                checked={remove}
                onChange={(e) => setRemove(e.target.checked)}
              />
              移除密钥
            </label>
          )}
          {importing && (
            <label>
              <input
                type="checkbox"
                disabled={!draft.has_key}
                checked={copy}
                onChange={(e) => setCopy(e.target.checked)}
              />
              复制 API 密钥
            </label>
          )}
          <button className="primary">
            {importing ? "确认导入" : "保存供应商"}
          </button>
        </form>
      </fieldset>
    </section>
  );
}
