## ADDED Requirements

### Requirement: 精简且可验证的 Windows 安装包

Windows x64 Release SHALL 保留本机三角色、Web/移动端入口及已支持的模型和工具能力，并以安装包下载体积为主要优化目标。

#### Scenario: 精简生产构建
- **WHEN** 构建标准 Windows NSIS Release
- **THEN** 冻结核心不携带测试框架和云仪未接入的框架能力，保留实际所需的动态导入、模型 SDK、协议、迁移及前端静态资源
- **AND** Rust 使用体积优先 Release，NSIS 使用整体 LZMA 压缩，保留独立的磁盘优先及完整依赖诊断构建

#### Scenario: 产物级验证
- **WHEN** 完成冻结核心或 NSIS 安装包构建
- **THEN** 检查冻结模块、静态资源及实际安装包字节数，分别报告冻结目录体积与安装包体积
- **AND** 以可配置的 40 MiB 为首轮目标，支持显式超预算失败；不得把代理压缩结果或源码测试视为 Windows 安装包实测
- **AND** 在隔离数据目录验收真实冻结进程的三角色、Web 资源与已支持模型协议。
