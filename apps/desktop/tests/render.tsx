import { render as renderReact, type RenderOptions } from "@testing-library/react";
import type { PropsWithChildren, ReactElement } from "react";
import { HintProvider } from "../src/design-system/components/Hint";

// Match the production provider from main.tsx rather than hiding tooltip errors.
export function render(ui: ReactElement, options: RenderOptions = {}) {
  const Wrapper = options.wrapper;
  function Providers({ children }: PropsWithChildren) {
    return <HintProvider delayDuration={450}>{Wrapper ? <Wrapper>{children}</Wrapper> : children}</HintProvider>;
  }
  return renderReact(ui, { ...options, wrapper: Providers });
}
