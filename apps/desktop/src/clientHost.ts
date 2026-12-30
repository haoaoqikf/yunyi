/** 各宿主只适配传输和本机能力，共用业务请求与响应校验。 */
import { invoke as nativeInvoke } from "@tauri-apps/api/core";
import { listen as nativeListen, type Event as TauriEvent, type UnlistenFn } from "@tauri-apps/api/event";
import * as android from "./host/android";
import * as browser from "./host/browser";
import { browserClient, mobileClient } from "./host/capabilities";

export { browserClient, mobileClient, connectionNotice } from "./host/capabilities";
export { connectBrowser, logoutBrowser } from "./host/browser";
export { mobileSaved, pairMobile, scanMobile, unlinkMobile, openMobileLink } from "./host/android";

export async function listen<T>(name: string, callback: (event: TauriEvent<T>) => void): Promise<UnlistenFn> {
  if (mobileClient()) return android.listen(name, callback);
  if (browserClient()) return browser.listen(name, callback);
  return nativeListen<T>(name, callback);
}

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (mobileClient()) return android.invoke<T>(command, args);
  if (browserClient()) return browser.invoke<T>(command, args);
  return nativeInvoke<T>(command, args);
}
