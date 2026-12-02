## Why

逐次授权打断执行任务。云仪需要通过一次可撤回的全局授权建立信任，让用户在首次使用时了解当前完整的能力范围，并在具体情境需要时征求用户决定。

## What Changes

- **BREAKING** 将云仪的逐次授权替换为全局永久授权，缺少授权时可授予全部功能或取消任务。
- 在对话中查看和撤回授权，并从桌面托盘紧急停止执行。
- 提供通用决策确认，接入启动关口、后台暂停和执行审计。
- 委托沿用 Claude Code 自身权限配置。

## Capabilities

### New Capabilities

- `global-execution-trust` 管理全局授权、撤回、执行关口和审计。
- `decision-confirmation` 在对话中收集具体操作确认和方案选择。

### Modified Capabilities

- `local-execution` 使用全局授权执行本地工具。
- `acp-delegation` 在委托入口检查全局授权并保留执行器权限。
- `interaction-surfaces` 承载全局授权、权限清单、撤回及决策确认。
- `pr-follow-up` 依据全局授权暂停或恢复后台采集。
- `desktop-runtime` 从托盘直接触发紧急停止。

## Impact

涉及 Python 核心、SQLite、ACP、共享协议、桌面对话与托盘，以及本地和安装版验收。
