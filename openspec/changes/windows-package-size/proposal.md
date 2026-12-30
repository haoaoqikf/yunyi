# Windows 安装包体积优化

保留单机 Client、Server、Worker、Web 与 Android 接入的完整功能，缩小 x64 NSIS Release 下载体积。精简冻结依赖的未用集成，明确 Python 内层与 NSIS 外层压缩策略，启用 Rust Release 体积参数并增加产物级验收。保留独立诊断构建，避免用删减业务能力或更换运行时来换取小安装包。
