import { createRoot } from "react-dom/client";
import App from "./App";
import { OpenUITheme } from "./design-system/OpenUITheme";
import { applyAppearance, readAppearance } from "./appearance";
import "./style.css";

applyAppearance(readAppearance());
createRoot(document.getElementById("root")!).render(<OpenUITheme><App /></OpenUITheme>);
