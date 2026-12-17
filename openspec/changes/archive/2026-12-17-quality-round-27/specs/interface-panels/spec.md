## ADDED Requirements

### Requirement: CSV 的当前核对行在宽窄界面一致

CSV 表格和窄窗记录的核对入口 SHALL 表达当前选中的证据行。切换行或窗口宽度时，选中反馈 SHALL 与当前证据内容保持一致。

#### Scenario: 在普通宽表切换核对行后缩小窗口

- **WHEN** 用户切换核对行并调整窗口宽度
- **THEN** 只有当前核对行被标记，证据内容及表格结构不变
