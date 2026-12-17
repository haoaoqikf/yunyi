## ADDED Requirements

### Requirement: 矩形树合计直接累加叶节点

矩形树总计和小计 SHALL 从原叶节点值累加后再转换显示，不把已舍入的小计作为下一层输入。

#### Scenario: 扁平与多层树包含相同叶值

- **WHEN** 用户比较两棵叶值相同但层次不同的树
- **THEN** 合计一致，且原叶数据保持
