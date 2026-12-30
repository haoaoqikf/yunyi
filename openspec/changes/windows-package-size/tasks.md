## 1. 实现

- [x] 精简 PyInstaller 未使用的 Harness 能力和测试框架，保持关键依赖及资源。
- [x] Rust Release 体积优先、NSIS LZMA 整体压缩、磁盘优先及完整依赖诊断模式。
- [x] 增加冻结产物验证、安装包体积检测及回归测试。

## 2. 验收

- [x] 同一 Linux x64 环境的冻结核心 tar + xz -1：63.21 → 50.23 MiB（-20.5%）；冻结目录实际字节：143.97 → 178.14 MiB。保留模块 8,956 个的解压字节码逐一一致；此为代理尺寸，不是 NSIS 实测。
- [x] Linux 隔离冻结入口实际三角色、Web、OpenAI-compatible/Anthropic SDK、Worker 文件读写与终端验收（Windows 原生验收单列）。
- [ ] Windows x64 原生 NSIS 安装包构建、实际体积及安装后进程验收。
- [ ] 真实 DeepSeek 合成输入验收（隔离冻结入口实际请求未返回测试标识；未确认供应商失败原因，不能计为通过）。
