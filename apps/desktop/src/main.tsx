import { HintProvider } from "./design-system/components/Hint";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SurfaceMotion } from "./design-system/SurfaceMotion";
import { OpenUITheme } from "./design-system/OpenUITheme";
import { applyAppearance, readAppearance } from "./appearance";
import "./style.css";

applyAppearance(readAppearance());
createRoot(document.getElementById("root")!).render(<SurfaceMotion><HintProvider delayDuration={450}><OpenUITheme><App /></OpenUITheme></HintProvider></SurfaceMotion>);
