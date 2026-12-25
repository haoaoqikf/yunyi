import { HintProvider } from "./design-system/components/Hint";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SurfaceMotion } from "./design-system/SurfaceMotion";
import { OpenUITheme } from "./design-system/OpenUITheme";
import { applyAppearance, readAppearance } from "./appearance";
import "./style.css";
import { browserClient, connectBrowser } from "./clientHost";
import { Button } from "./design-system/components/Button";

applyAppearance(readAppearance());
const root = createRoot(document.getElementById("root")!);
const showApp = () => root.render(<SurfaceMotion><HintProvider delayDuration={450}><OpenUITheme><App /></OpenUITheme></HintProvider></SurfaceMotion>);
if (!browserClient()) showApp();
else {
  root.render(<main className="web-connect"><h1>云仪</h1><p role="status">正在连接本机智能中枢…</p></main>);
  void connectBrowser().then(showApp).catch(() => root.render(
    <main className="web-connect"><h1>云仪</h1><h2>连接本机智能中枢</h2>
      <p>请在云仪桌面点击「网页端」，或在命令行运行 yunyi-core --role web。</p>
      <p>网页连接仅限本机，授权码一次有效。服务重启后请重新打开。</p>
      <Button onClick={() => location.reload()}>重新连接</Button>
    </main>));
}
