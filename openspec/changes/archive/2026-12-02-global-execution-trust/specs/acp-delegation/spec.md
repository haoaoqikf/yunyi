## ADDED Requirements

### Requirement: 委托入口校验与原生执行器交互

云仪 SHALL 在发起委托前检查全局授权。Claude Code SHALL 按自身配置处理内部权限交互，云仪只传接其原生选项及用户决定。

#### Scenario: Claude Code 请求内部权限

- **WHEN** 已全局授权的云仪发起委托且执行器请求权限
- **THEN** 云仪沿用执行器的模式与选项，全局授权不会替用户自动答复

## REMOVED Requirements

### Requirement: 在原对话中确认工具权限

**Reason** 由全局授权和明确的执行边界取代。
**Migration** 旧决定仅供回看，当前执行采用新规则。
