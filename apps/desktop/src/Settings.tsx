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
export function Settings({
  data,
  refresh,
}: {
  data: SettingsData;
  refresh: () => Promise<void>;
}) {
  const [draft, set] = useState<Draft>(blank);
  const [key, setKey] = useState("");
  const [remove, setRemove] = useState(false);
  const [importing, setImport] = useState(false);
  const [copy, setCopy] = useState(false);
  const [repo, setRepo] = useState(data.github.repo);
  const [token, setToken] = useState("");
  const [adapter, setAdapter] = useState(data.adapter);
  const [workspace, setWorkspace] = useState(data.workspace);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState<Record<string, string>>({});
  function edit(p?: Provider) {
    set(p ? { ...p, models: p.models.join("\n") } : blank);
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
      set({ ...p, models: p.models.join("\n") });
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
      <fieldset disabled={busy}>
        <legend>问答供应商</legend>
        {data.providers.map((p) => {
          const selected =
            model[p.id] ??
            (data.default?.id === p.id ? data.default.model : p.models[0]);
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
                  <option key={m}>{m}</option>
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
                  .filter(Boolean),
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
            模型 ID（每行一个）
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
      <fieldset disabled={busy}>
        <legend>本地工作目录</legend>
        <p className="setting-hint">
          云仪只能在这个目录内读取文件、写入文件和执行命令；写入与命令仍会逐次确认。
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await call("workspace.configure", { path: workspace });
            });
          }}
        >
          <label>
            授权目录
            <input
              placeholder="例如 C:\\Users\\me\\notes"
              value={workspace}
              onChange={(e) => setWorkspace(e.target.value)}
            />
          </label>
          <button>保存目录</button>
        </form>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>GitHub 只读采集</legend>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await call("github.configure", { repo, key: token || undefined });
              setToken("");
            });
          }}
        >
          <label>
            授权仓库
            <input
              required
              placeholder="owner/repo"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            />
          </label>
          <label>
            只读凭据
            <input
              type="password"
              autoComplete="new-password"
              placeholder={data.github.has_key ? "已配置，留空保留" : "待配置"}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <button>保存仓库</button>
        </form>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Claude Code 执行配置</legend>
        <p className="setting-hint">
          复杂任务可以直接说「把这件事交给 Claude」；确认工作目录后才会开始执行。
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await call("adapter.configure", { path: adapter });
            });
          }}
        >
          <label>
            独立 ACP 适配器路径
            <input
              required
              value={adapter}
              onChange={(e) => setAdapter(e.target.value)}
            />
          </label>
          <button>保存适配器</button>
        </form>
      </fieldset>
    </section>
  );
}
