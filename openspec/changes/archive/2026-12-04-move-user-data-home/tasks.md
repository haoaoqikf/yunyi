## 1. 实现与验证

- [x] 1.1 统一默认路径，隔离 WebView2，更新说明并运行验证。
- [x] 1.2 构建并验证安装版，迁移本机数据。
- [x] 1.3 永久删除旧目录，确认目录不存在。

## 验证记录

- Python 核心入口 3 项、桌面 129 项、Rust 2 项测试通过。Windows x64 NSIS 构建与覆盖安装通过。
- SQLite 从 0012 升级到 0013。安装和重启后核对 49 条历史消息、默认模型和 1 个供应商凭据状态，数据库完整性检查通过。核心使用 `%USERPROFILE%\.yunyi`，WebView2 使用独立目录。
- 删除前比对：新库 59 条消息、1 个供应商、schema 0013 且完整性通过，旧库 49 条消息、schema 0012，已被新库取代。确认安装版正在使用 `%USERPROFILE%\.yunyi` 与 `app.yunyi.desktop.webview`，未占用旧目录。
- 永久删除 `%LOCALAPPDATA%\app.yunyi.desktop`（旧数据与旧 WebView2 数据）及被替代的 `%LOCALAPPDATA%\app.yunyi.desktop.e2e`，核对两个目录均不存在；安装版进程仍在运行并从 `%USERPROFILE%\.yunyi` 读取数据。
