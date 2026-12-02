## ADDED Requirements

### Requirement: 托盘紧急停止

桌面 SHALL 提供直接调用核心的紧急停止与全部撤权入口。

#### Scenario: 模型连接不可用

- **WHEN** 用户点击托盘紧急停止
- **THEN** 核心阻断新执行、撤权并尝试终止在途任务，分别反馈权限和执行结果
