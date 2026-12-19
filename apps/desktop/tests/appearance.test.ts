// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { applyAppearance, syncNativeTitlebar } from "../src/appearance";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

it("将独立不透明配色同步到 Windows 标题栏，并响应应用及系统外观变化", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const theme = new EventTarget();
  vi.stubGlobal("matchMedia", () => theme);
  const toolbar = document.createElement("header");
  toolbar.style.backgroundColor = "rgba(240, 244, 250, 0.5)";
  const palette = document.createElement("span");
  palette.hidden = true;
  toolbar.append(palette);
  document.body.append(toolbar);
  palette.style.backgroundColor = "#f5f5f7";
  palette.style.color = "#22242b";
  const unsubscribe = syncNativeTitlebar(palette);

  try {
    expect(invoke).toHaveBeenLastCalledWith("sync_titlebar", {
      caption: [245, 245, 247], text: [34, 36, 43],
    });
    palette.style.backgroundColor = "#24252a";
    palette.style.color = "#f1f1f5";
    applyAppearance("dark");
    await Promise.resolve();
    expect(invoke).toHaveBeenLastCalledWith("sync_titlebar", {
      caption: [36, 37, 42], text: [241, 241, 245],
    });
    theme.dispatchEvent(new Event("change"));
    expect(invoke).toHaveBeenCalledTimes(3);
  } finally {
    unsubscribe?.();
    toolbar.remove();
    delete document.documentElement.dataset.appearance;
    vi.unstubAllGlobals();
  }
});
