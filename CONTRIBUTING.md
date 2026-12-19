# 贡献与反馈

## 报告问题

在 [Issues](https://github.com/haoaoqikf/yunyi/issues) 描述操作步骤、预期和实际结果、Windows 版本，以及使用的云仪版本或提交。图表和文件问题最好附能复现的小型演示数据。请移除 API 密钥、私密会话、个人路径和原文件中的敏感值。

## 提交改动

1. 按 [README](README.md#在-windows-从源码启动) 启动；需要背景时参考[项目架构](ARCHITECTURE.md)和[行为规格](openspec/specs/)。
2. 每个 PR 聚焦一个问题，附本次验证。修改界面时优先从实际入口验证，并说明 Windows 原生和浏览器测试分别覆盖了什么。
3. 前端可运行 `npm test`，有用的完整场景和环境变量见[桌面测试与验收](tests/desktop/README.md)。

用隔离项目和演示数据复现。PR 里不需要放个人模型密钥或本机数据目录。
