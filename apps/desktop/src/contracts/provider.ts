export type Api = "anthropic" | "openai";
export interface Provider {
  id: string;
  name: string;
  api: Api;
  base_url: string;
  models: {
    id: string;
    context_window: number;
    max_output_tokens?: number;
    image_input?: "supported" | "unsupported" | "unknown";
  }[];
  has_key: boolean;
}
export interface ConfigInfo {
  name: string;
  label: string;
  affects: "answer" | "long_term" | "boundary";
  confirm: "direct" | "inline" | "surface";
  form: string | null;
  secret: boolean;
  options: string[];
  hint: string;
  configured: boolean;
  value: string;
}
export type AcpExecutor = "claude" | "codex";
export interface AcpStatus {
  default: AcpExecutor | "";
  agents: { id: AcpExecutor; label: string; version: string;
    state: "missing" | "available" | "connected" | "authenticated" | "login_required" }[];
}
export interface SettingsData {
  providers: Provider[];
  default: { id: string; model: string } | null;
  config?: ConfigInfo[];
}
/** 面板：模型现场组合的界面。字段与核心 `panels.py` 的登记一一对应。 */
