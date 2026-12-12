## Why
预览、工作台和发现已有稳定的生命周期，但状态切换缺少连续反馈。只做淡入无法区分加载、切换、关闭及恢复。

## What Changes
- 预览工具条做轻量入场、布局过渡和无交互的退出轨迹，原内容仍由预览宿主管理。
- 工作台切换只淡入中央内容；发现条目退出及补位不干扰对话。
- 用户发送与模型状态提供即时反馈，正文和图表不等待动画。

## Capabilities
### New Capabilities
- `surface-motion`: Desktop visual feedback for previews, workspaces and replies.

## Impact
仅桌面表现与业务端到端验收，不改模型、协议、Surface 生命周期或文件权限。
