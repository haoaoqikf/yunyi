## ADDED Requirements

### Requirement: 全局授权后按具体决策规则执行

本地文件与命令执行 SHALL 在实际调用前通过全局授权检查。对用户设定了强制确认规则的操作 SHALL 校验当前操作的决定。

#### Scenario: 全局授权后的编辑

- **WHEN** 授权覆盖本地文件且目标位于配置目录内
- **THEN** 云仪可完成编辑，适用的强制确认规则仍生效

#### Scenario: 缺少全局授权

- **WHEN** 本地任务需要未覆盖的执行能力
- **THEN** 核心暂停并展示全部授权或取消任务的选项

## REMOVED Requirements

### Requirement: 副作用操作先获得授权

**Reason** 由全局授权和明确的执行边界取代。
**Migration** 旧决定仅供回看，当前执行采用新规则。
