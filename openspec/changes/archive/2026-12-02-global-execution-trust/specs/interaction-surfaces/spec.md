## ADDED Requirements

### Requirement: 全局授权与决策组件

核心 SHALL 从权威状态生成全局授权、权限清单、撤回及决策确认组件，交互动作 SHALL 校验版本。

#### Scenario: 操作旧授权卡片

- **WHEN** 用户操作已完成、已撤回或版本过期的授权卡片
- **THEN** 授权状态保持原样，并返回当前交互状态
