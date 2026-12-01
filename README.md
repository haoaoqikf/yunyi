# 云仪（Yunyi Agent）

云仪是一个面向个人的 AI 助理。它持续感知用户授权的数据源，围绕用户正在推进的事项判断哪些变化值得关注，减少反复查看和跟进的负担。

项目当前处于初始化阶段。产品定位、第一阶段范围和评估指标见[项目纲领](docs/PROJECT_CHARTER.md)。开发协作约定见 [AGENTS.md](AGENTS.md)。

## 使用 OpenSpec

仓库使用 OpenSpec 的 `spec-driven` 工作流，项目语言和上下文见[配置文件](openspec/config.yaml)。在新开发机上可用 `npm install -g @fission-ai/openspec@1.11.0` 安装与本仓库初始化时一致的 CLI。

在仓库根目录运行以下命令，可查看进行中的变更并校验全部规格与变更。

```sh
openspec list
openspec validate --all --strict
```

在 Codex 中打开本仓库后，可用 `$openspec-propose` 起草变更提案。`openspec/changes/` 保存提案、设计和任务，`openspec/specs/` 保存归档后生效的规格。
