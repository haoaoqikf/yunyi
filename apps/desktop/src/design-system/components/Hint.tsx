import { TooltipProvider as HintProvider, TooltipRoot, TooltipTrigger, TooltipContent } from "./ui/overlay";
import type { ReactElement } from "react";

export { HintProvider };

export function Hint({label, children}: {label: string; children: ReactElement}) {
  return <TooltipRoot>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </TooltipRoot>;
}
