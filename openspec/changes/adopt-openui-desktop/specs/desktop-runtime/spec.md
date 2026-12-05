## ADDED Requirements

### Requirement: 本地驱动的 OpenUI 聊天
桌面 MUST 通过本机核心发送、停止、读取与恢复单一对话，OpenUI 不维护独立持久化数据。

#### Scenario: 停止生成后重新打开
- **WHEN** 用户停止生成，然后重新打开窗口
- **THEN** 时间线从本地核心恢复，保留已持久化的正文和当前版本内容，不重发问题
