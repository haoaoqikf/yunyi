## ADDED Requirements

### Requirement: 环形图保留至少一个有面积的类别

环形图的图例 SHALL 和饼图一致，不允许隐藏最后一个有面积的扇区；已有隐藏的其它类别仍可再次显示。

#### Scenario: 只剩最后一个正值

- **WHEN** 用户切换该图例项
- **THEN** 不把可读图变成空白图
