## ADDED Requirements

### Requirement: PDF 翻到新页后从页首阅读

显式翻到新的 PDF 页时，预览 SHALL 从目标页顶部呈现，不沿用前一页的纵向位置；恢复已读视图仍按原有规则。

#### Scenario: 旧页已向下滚动

- **WHEN** 用户从旧页下半部分翻到下一页
- **THEN** 新页首段立即可见
