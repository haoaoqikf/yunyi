import validate from "virtual:yunyi-protocol";
import { invoke, browserClient, mobileClient, openMobileLink } from "./clientHost";

export const validEnvelope = validate;
export type Call = <T = Record<string, unknown>>(
  method: string,
  params?: Record<string, unknown>,
) => Promise<T>;

export const call: Call = async <T>(method: string, params = {}) => {
  const id = crypto.randomUUID();
  const request = { version: 1, kind: "request", id, method, params };
  const response = await invoke<{
    kind: string;
    id: string;
    error?: string;
    result: T;
  }>("core_request", { request });
  if (
    !validEnvelope(response) ||
    response.kind !== "response" ||
    response.id !== id
  ) {
    throw new Error("核心返回了不兼容的消息。");
  }
  if (response.error) throw new Error(response.error);
  return response.result;
};

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** 只从网页工具栏上的显式操作调用。失败留在原面板，不隐式跳转。 */
export async function openExternal(url: string) {
  if (mobileClient()) return openMobileLink(url);
  if (browserClient()) {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
      throw new Error("不支持此网页地址。");
    window.open(parsed.href, "_blank", "noopener,noreferrer");
    return;
  }
  await call("browser.open", { url });
}
