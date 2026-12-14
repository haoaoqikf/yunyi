## ADDED Requirements

### Requirement: 内容展开连续且状态独立

桌面 SHALL 只让可见的预览工具条过渡，不延迟预览业务状态，也不因动画重建 PDF、网页或图表。退出时 SHALL 立即移除原交互界面并恢复焦点。

#### Scenario: 嵌入和展开之间切换后返回

- **WHEN** 用户展开、调整窗口或收起预览
- **THEN** 界面在保留参数和阅读现场的基础上提供连续反馈，关闭后回到原操作位置

## MODIFIED Requirements


### Requirement: 工作台及发现的低干扰反馈

异步视图与发现条目 SHALL 根据实际状态变化反馈，不能替换输入框、丢弃草稿或让已退出的区域保持可操作。

#### Scenario: 忽略单条或全部发现

- **WHEN** 用户忽略发现且核心确认更新
- **THEN** 剩下的条目补位，清空时移除内容流中的占位，并保有对话阅读锚点和草稿

## REMOVED Requirements

### Requirement: 预览连续且状态独立
**Reason**: 以单主区展开替代全局分栏。
**Migration**: 现有内容按相同原位入口展开和收起。
