import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Sheet } from "./design-system/components/Sheet";
import { CheckField, NumberInput, Select } from "./design-system/components/FormControls";
import { Input } from "./design-system/components/Input";
import { Button } from "./design-system/components/Button";
import { call, errorText, type Api, type Provider, type SettingsData } from "./client";

const presets = [
  ["DeepSeek 官方", "https://api.deepseek.com"],
  ["阿里云百炼", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
  ["火山引擎", "https://ark.cn-beijing.volces.com/api/v3"],
  ["OpenCode Go", "https://opencode.ai/inference/go/openai/v1"],
] as const;
const units = { K: 1024, M: 1_000_000 };
type Unit = keyof typeof units;
type ImageInput = "supported" | "unsupported" | "unknown";
const newModel = () => ({
  id: "",
  size: "256",
  unit: "K" as Unit,
  output: "",
  image_input: "unknown" as ImageInput,
});
const blank = () => ({
  name: "", api: "openai" as Api, base_url: "", models: [newModel()],
});

export function Settings({ data, refresh, disabled = false }: {
  data: SettingsData; refresh: () => Promise<void>; disabled?: boolean;
}) {
  const [editor, setEditor] = useState<{ provider?: Provider }>();
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!editor && opener.current) {
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [editor]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const current = data.providers.find((p) => p.id === data.default?.id);

  async function run(action: () => Promise<unknown>, note: string) {
    setBusy(true);
    setStatus("");
    try {
      await action();
      setStatus(note);
      try {
        await refresh();
      } catch {
        setStatus(`${note}。列表尚未更新，请重新读取模型配置。`);
      }
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function select(id: string, model?: string) {
    if (id && model) void run(() => call("provider.select", { id, model }), "已切换默认模型");
  }
  return (
    <section className="settings">
      <p role="status" className="notice">{status}</p>
      <fieldset disabled={busy || disabled}>
        <legend>当前问答</legend>
        <label>已配置供应商
          <Select tone="soft" value={current?.id ?? ""} onChange={(e) => {
            const provider = data.providers.find((p) => p.id === e.target.value);
            if (provider) select(provider.id, provider.models[0]?.id);
          }}>
            <option value="" disabled>请选择供应商</option>
            {data.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </label>
        <label>默认模型
          <Select tone="soft" disabled={!current} value={data.default?.model ?? ""}
            onChange={(e) => current && select(current.id, e.target.value)}>
            {!current && <option value="">请选择模型</option>}
            {current?.models.map((m) => <option key={m.id}>{m.id}</option>)}
          </Select>
        </label>
      </fieldset>
      <fieldset disabled={busy || disabled}>
        <legend>供应商管理</legend>
        <div className="settings-actions">
          <Button data-purpose="commit" onClick={(e) => { opener.current = e.currentTarget; setEditor({}); }}>添加供应商</Button>
        </div>
        {!data.providers.length && <p className="setting-hint">还没有供应商。测试连接成功后，可以保存并直接使用该模型。</p>}
        {data.providers.map((p) => (
          <div className="provider" key={p.id}>
            <strong>{p.name}</strong>
            <small>{p.id === current?.id ? "当前使用" : p.has_key ? "已配置密钥" : "待配置密钥"}</small>
            <Button variant="quiet" onClick={(e) => { opener.current = e.currentTarget; setEditor({ provider: p }); }}>编辑</Button>
            <Button variant="quiet" onClick={() => {
              if (window.confirm("删除此供应商及其密钥？"))
                void run(() => call("provider.delete", { id: p.id }), "已删除供应商");
            }}>删除</Button>
          </div>
        ))}
      </fieldset>
      {editor && <ProviderEditor provider={editor.provider} offerFirstModel={!data.default} close={() => setEditor(undefined)}
        saved={(model) => {
          const outcome = model ? `已保存并设为当前模型：${model}` : "已保存供应商";
          setEditor(undefined);
          setStatus(outcome);
          void refresh().catch(() => setStatus(`${outcome}。列表尚未更新，请重新读取模型配置。`));
        }} />}
    </section>
  );
}

function ProviderEditor({ provider, offerFirstModel, close, saved }: {
  provider?: Provider; offerFirstModel: boolean; close: () => void; saved: (model?: string) => void;
}) {
  const [draft, setDraft] = useState(() => provider ? {
    name: provider.name, api: provider.api, base_url: provider.base_url,
    models: provider.models.map((m) => ({
      id: m.id, size: String(m.context_window / units.K), unit: "K" as Unit,
      output: m.max_output_tokens === undefined ? "" : String(m.max_output_tokens),
      image_input: (m.image_input ?? "unknown") as ImageInput,
    })),
  } : blank());
  const [preset, setPreset] = useState("");
  const [credential, setCredential] = useState({ key: "", remove: false });
  const { key, remove } = credential;
  const [verified, setVerified] = useState<{ draft: typeof draft; credential: typeof credential; model: string }>();
  const connected = verified?.draft === draft && verified.credential === credential;
  const activeModel = offerFirstModel && connected ? verified.model : undefined;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const operationStatus = useRef<HTMLParagraphElement>(null);
  const submitter = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (busy) {
      operationStatus.current?.focus({ preventScroll: true });
    } else if (operationStatus.current === document.activeElement) {
      submitter.current?.focus({ preventScroll: true });
    }
  }, [busy]);
  const fieldBase = useId();
  const addedModel = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (addedModel.current === null) return;
    const index = addedModel.current;
    addedModel.current = null;
    document.getElementById(`${fieldBase}-model-${index}`)?.focus();
  }, [draft.models.length, fieldBase]);
  type ModelField = "id" | "size" | "output";
  const [fieldError, setFieldError] = useState<{ index: number; field: ModelField; message: string }>();
  const fieldId = (index: number, field: ModelField) => field === "id"
    ? `${fieldBase}-model-${index}` : `${fieldBase}-${index}-${field}`;
  useEffect(() => {
    if (!fieldError) return;
    const input = document.getElementById(fieldId(fieldError.index, fieldError.field));
    input?.closest("label")?.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" });
    input?.focus({ preventScroll: true });
  }, [fieldBase, fieldError]);

  function changeModel(index: number, change: Partial<ReturnType<typeof newModel>>) {
    if (fieldError?.index === index && (fieldError.field in change || "unit" in change)) setFieldError(undefined);
    setDraft({ ...draft, models: draft.models.map((m, i) => i === index ? { ...m, ...change } : m) });
  }
  function errorProps(index: number, field: ModelField) {
    const invalid = fieldError?.index === index && fieldError.field === field;
    return { id: fieldId(index, field), "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? `${fieldId(index, field)}-error` : undefined };
  }
  function inlineError(index: number, field: ModelField) {
    return fieldError?.index === index && fieldError.field === field &&
      <span id={`${fieldId(index, field)}-error`} role="alert" className="settings-field-error">{fieldError.message}</span>;
  }
  async function submit(test: boolean) {
    if (busy) return;
    setStatus("");
    if (test) setVerified(undefined);
    const models = [];
    const ids = new Set<string>();
    for (const [index, m] of draft.models.entries()) {
      const id = m.id.trim();
      if (ids.has(id)) {
        setFieldError({ index, field: "id", message: "模型 ID 已存在，请给这一行填写不同的 ID。" }); return;
      }
      ids.add(id);
      const tokens = m.size.trim() ? Number(m.size) * units[m.unit] : 262144;
      const context_window = Math.round(tokens);
      if (!Number.isSafeInteger(context_window) || context_window < 8192 ||
          Math.abs(tokens - context_window) > Number.EPSILON * Math.abs(tokens)) {
        setFieldError({ index, field: "size", message: "上下文窗口须换算为至少 8192 个完整 Token。" }); return;
      }
      const max_output_tokens = m.output.trim() ? Number(m.output) : undefined;
      if (max_output_tokens !== undefined && (!Number.isSafeInteger(max_output_tokens) || max_output_tokens < 1)) {
        setFieldError({ index, field: "output", message: "最大输出须为正整数 Token。" }); return;
      }
      models.push({ id, context_window, max_output_tokens, image_input: m.image_input });
    }
    setFieldError(undefined);
    const activate = test ? undefined : activeModel;
    setStatus(test ? "正在测试连接…" : activate ? "正在保存并启用模型…" : "正在保存供应商…");
    setBusy(true);
    try {
      await call(test ? "provider.test" : "provider.save", {
        config: { ...draft, models }, id: provider?.id, key: remove ? "" : key || undefined,
        ...(activate ? { active_model: activate } : {}),
      });
      if (test) {
        setVerified({ draft, credential, model: models[0].id });
        setStatus("");
      } else saved(activate);
    } catch (error) {
      setStatus(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return <Sheet className="settings-editor" labelledBy="provider-editor-title" close={close} busy={busy}>
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const button = (e.nativeEvent as SubmitEvent).submitter;
        if (button instanceof HTMLButtonElement) submitter.current = button;
        void submit(button?.getAttribute("value") === "test");
      }}>
      <h3 id="provider-editor-title">{provider ? "编辑供应商" : "添加供应商"}</h3>
      <div className="settings-fields">
      <fieldset disabled={busy}>
        {!provider && <label>供应商预设
          <Select data-initial-focus required value={preset} onChange={(e) => {
            const name = e.target.value;
            const entry = presets.find(([label]) => label === name);
            setPreset(name);
            setFieldError(undefined);
            setCredential({ key: "", remove: false });
            setDraft({ ...blank(), name: entry?.[0] ?? "", base_url: entry?.[1] ?? "" });
          }}>
            <option value="" disabled>请选择</option>
            {presets.map(([name]) => <option key={name}>{name}</option>)}
            <option>自定义</option>
          </Select>
        </label>}
        {(provider || preset) && <>
          <label>显示名称<Input data-initial-focus={provider ? true : undefined} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label>API 密钥<Input type="password" autoComplete="new-password" disabled={remove}
            placeholder={provider?.has_key ? "已配置，留空保留" : "请输入 API 密钥"}
            value={key} onChange={(e) => setCredential({ ...credential, key: e.target.value })} /></label>
          {provider?.has_key && <CheckField checked={remove} onChange={(e) =>
            setCredential({ ...credential, remove: e.target.checked })}>移除密钥</CheckField>}
          <details open={preset === "自定义" || !!provider}>
            <summary>高级设置</summary>
            <label>接口类型<Select value={draft.api} onChange={(e) => setDraft({ ...draft, api: e.target.value as Api })}>
              <option value="openai">OpenAI Chat Completions</option>
              <option value="anthropic">Anthropic Messages</option>
            </Select></label>
            <label>API 地址<Input required type="url" value={draft.base_url}
              onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} /></label>
          </details>
          <h4>模型配置</h4>
          {draft.models.map((m, i) => <div className="settings-model" key={i}>
            <label>模型 ID<Input {...errorProps(i, "id")} aria-label="模型 ID" required value={m.id}
              onChange={(e) => changeModel(i, { id: e.target.value })} />{inlineError(i, "id")}</label>
            <label>上下文窗口<NumberInput {...errorProps(i, "size")} aria-label="上下文窗口" step="any" min="0" placeholder="256" value={m.size}
              onChange={(e) => changeModel(i, { size: e.target.value })} />{inlineError(i, "size")}</label>
            <label>单位<Select value={m.unit} onChange={(e) => {
              const unit = e.target.value as Unit;
              const tokens = m.size.trim() ? Number(m.size) * units[m.unit] : 262144;
              changeModel(i, { unit, size: String(tokens / units[unit]) });
            }}><option>K</option><option>M</option></Select></label>
            <label>最大输出（Token）<NumberInput {...errorProps(i, "output")} aria-label="最大输出（Token）" min="1" placeholder="留空使用供应商默认" value={m.output}
              onChange={(e) => changeModel(i, { output: e.target.value })} />{inlineError(i, "output")}</label>
            <label>图片输入<Select value={m.image_input} onChange={(e) =>
              changeModel(i, { image_input: e.target.value as ImageInput })}>
              <option value="unknown">未确定</option>
              <option value="supported">支持</option>
              <option value="unsupported">不支持</option>
            </Select></label>
            {draft.models.length > 1 && <Button variant="quiet" onClick={() => {
              setFieldError(undefined);
              setDraft({ ...draft, models: draft.models.filter((_, j) => i !== j) });
            }}>移除模型</Button>}
          </div>)}
          <Button variant="quiet" onClick={() => {
            addedModel.current = draft.models.length;
            setDraft({ ...draft, models: [...draft.models, newModel()] });
          }}>添加模型</Button>
        </>}
      </fieldset>
      </div>
      <p ref={operationStatus} tabIndex={-1} role="status" className="notice">{status || (connected ? "连接成功" : "")}</p>
      <div className="settings-actions">
        <Button variant="quiet" disabled={busy} onClick={close}>取消</Button>
        <Button type="submit" value="test" disabled={busy || !(provider || preset)}>测试连接</Button>
        <Button type="submit" data-purpose="commit" value="save" disabled={busy || !(provider || preset)}>
          {activeModel ? "保存并设为当前" : "保存供应商"}
        </Button>
      </div>
    </form>
  </Sheet>;
}
