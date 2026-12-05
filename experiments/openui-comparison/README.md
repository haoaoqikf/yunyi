# OpenUI 三版复利对照

在固定的 10 万本金、5% 和 7% 年化假设下，通过一个样板比较：
- 云仪现状：生产的复利对比、排序表和原生滑杆。
- OpenUI 默认：OpenUI 0.20.3 的实际 React 折线、滑杆、表格原语，使用默认主题。
- OpenUI · 云仪主题：同一组 OpenUI 组件，通过 ThemeProvider 映射云仪的设计令牌。

三个版本共用单一确定性数据、年限和选中年份。对照不加载模型、完整聊天外壳、图片预览、授权或任务服务；不进入生产工作区、主构建或 Tauri 发布包。

## 运行与验证

在仓库根目录运行：

```sh
npm ci
npm --prefix experiments/openui-comparison ci
npm --prefix experiments/openui-comparison run dev
```

构建后运行浏览器端到端验证：

```sh
npm --prefix experiments/openui-comparison run build
npm --prefix experiments/openui-comparison exec -- playwright-core install chromium --only-shell
npm --prefix experiments/openui-comparison run verify
```

也可以给 `YUNYI_TEST_CHROMIUM` 指定已有浏览器可执行文件，并用 `YUNYI_OPENUI_EVIDENCE` 保存三版桌面及候选版的深色、窄窗。 `?probe=missing` 在候选折线中插入一个真正的空值，验证正好一条系列切成了两段，不修改主样本的口径。

## 已验证与取舍

- 同一数据的 20 年终值为 38.70 和 26.53 万元，精确计算后差额四舍五入为 12.16 万元。浏览器实测了键盘与拖动滑杆、图中点选、表格行切换、刷新恢复、深色和 420 px 窄窗。
- [OpenUI 的生成目录](https://github.com/thesysdev/openui/blob/1d0c9f5/packages/react-ui/src/genui-lib/Charts/dataSchemas.ts)的系列值与独立 React 折线并非同一个输入契约。这个样板实测后者接受 null 并断线；不能据此放宽默认生成目录或跳过核心校验。
- 改用官方分组件 JS/CSS 导出后，Vite 日志中的供应商懒加载 JS 从约 613 kB 缩减到 69 kB（gzip，不含 CSS、公共入口）。去掉了整包和完整预设样式；未删仍服务于生产的组件。
- 复利原版的右轴、关键信息层级和少量刻度仍更适合这一特例。OpenUI 通用控件值得继续验证；不单凭截图替换现有排序表或无障碍读数行为。
- 尚未接批准后的生产生成路径；图用闭合固定样本验证，不宣称真实模型、WebView2 安装版已验收。
