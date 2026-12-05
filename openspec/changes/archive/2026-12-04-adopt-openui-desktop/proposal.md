## Why

云仪在本地维护聊天界面与动态渲染。为了扩充模型能组织的界面并减少维护，优先采用 OpenUI，同时保留已验收的中文阅读体验、离线预览和执行边界。

## What Changes

- 用 OpenUI 的聊天层或无头状态层接入本地核心，保持单一会话和 SQLite 的数据权威。
- 新动态回复使用受限的 OpenUI Lang；普通回复仍为 Markdown。
- 通用组件逐步采用 OpenUI，保留云仪的 ECharts、工程图、键盘操作、输入联动与设计变量。
- 按协作规则淘汰历史富内容的旧展示，不清理业务数据。
- 后台状态、任务、授权、资源读取和沙箱仍由云仪掌管。

## Capabilities

### Modified Capabilities

- `desktop-runtime`：本地对话通过 OpenUI 控制发送、流式展示和停止。
- `rich-replies`：新回复以 OpenUI Lang 受限区块组织。

## Impact

涉及桌面入口、回复组件、与核心之间的流式适配、OpenSpec 和浏览器／Windows 端到端场景。不启用第三方托管服务。
