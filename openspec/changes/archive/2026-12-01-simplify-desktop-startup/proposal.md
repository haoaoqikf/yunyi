## Why

日常窗口的侧栏和深色装饰占用了对话空间，启动时连接状态和空态也会先于历史出现。用户已确认以单栏对话和一个设置入口为主，并要求缩短恢复对话和可发送的等待。

## What Changes

- 提供浅色、深色和跟随系统的单栏桌面界面。
- 先恢复最近一屏对话，将本地核心与窗口并行启动，推迟非关键功能加载。
- 保留自然转题、交互回复、事项定位和委托确认。

## Capabilities

### New Capabilities

### Modified Capabilities

- `desktop-runtime`：提供连续会话的快速启动和唯一的设置入口。

## Impact

涉及 React 界面、Tauri 宿主、核心初始化和 Windows 打包验收。SQLite 仍是对话的权威数据源。
