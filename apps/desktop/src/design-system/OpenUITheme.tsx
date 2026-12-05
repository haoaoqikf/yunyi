import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { createTheme, ThemeProvider } from "@openuidev/react-ui/ThemeProvider";
import { subscribeAppearance } from "./appearance";

const theme = createTheme({
  background: "var(--canvas)", foreground: "var(--surface)", sunk: "var(--workspace-surface)",
  popoverBackground: "var(--surface)", borderDefault: "var(--line)", borderInteractive: "var(--control-line)",
  textNeutralPrimary: "var(--ink)", textNeutralSecondary: "var(--muted)", textNeutralTertiary: "var(--muted)",
  interactiveAccentDefault: "var(--action-fill)", interactiveAccentHover: "var(--blue)",
  fontBody: "var(--font-ui)", fontHeading: "var(--font-ui)", fontLabel: "var(--font-ui)", fontNumbers: "var(--numeric-font)",
  spaceS: "var(--space-2)", spaceM: "var(--space-4)", radiusXs: "var(--radius-1)", radiusM: "var(--radius-2)",
});

function appearance() {
  const value = document.documentElement.dataset.appearance;
  return value === "light" || value === "dark" ? value :
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function OpenUITheme({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeAppearance, appearance);
  return <ThemeProvider cssSelector="[data-yunyi-openui-theme]" mode={mode} lightTheme={theme} darkTheme={theme}>
    {children}
  </ThemeProvider>;
}
