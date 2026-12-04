## ADDED Requirements

### Requirement: 用户个人数据目录

云仪桌面与独立核心 SHALL 默认将数据库和后台任务保存在当前用户主目录下的 `.yunyi` 中。两者 SHALL 支持通过 `YUNYI_DATA_DIR` 指定绝对路径。独立核心的 `--data-dir` SHALL 优先于环境变量。WebView2 数据 SHALL 位于独立的本机缓存目录。

#### Scenario: 默认启动

- **WHEN** 用户未指定数据目录并启动云仪
- **THEN** 云仪从当前用户主目录下的 `.yunyi` 读取和保存个人数据

#### Scenario: 隔离启动

- **WHEN** 用户通过环境变量指定绝对路径
- **THEN** 云仪读取和保存指定路径中的个人数据
