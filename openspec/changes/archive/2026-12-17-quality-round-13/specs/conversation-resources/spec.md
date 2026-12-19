## ADDED Requirements

### Requirement: 历史搜索对输入和内容采用一致的 Unicode 大小写规则

历史检索 SHALL 让用户通过一致的 Unicode 大小写折叠搜索对话和已登记文件，保持现有分页和资源范围。

#### Scenario: 检索带重音或德语折叠字符的标题

- **WHEN** 用户用同一词的常见大小写或折叠形式搜索
- **THEN** 能找到原问答或文件名，展示内容保留原文
