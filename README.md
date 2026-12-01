# 云仪（yunyi）

yunyi 是一个以主动感知为核心的个人 AI 助理。它持续感知用户授权的数据源，结合用户的目标和正在推进的事项，判断哪些变化值得关注、何时提醒以及如何继续跟进，减少反复查看和决策的负担。

云仪以用户的生活和正在推进的事项为中心，由产品承担技术复杂性，让用户少操心、少操作、少遗漏。用户始终在同一条连续对话里提问、追问和跟进事项。

项目中文名「云仪」（yún yí）取自道教典籍《云笈七签》卷五十记载的一位耳神。这个名字借用聆听与感知的意象，寓意安静地感知变化、理解用户，并在恰当时机提醒。[古籍原文](https://www.shidianguji.com/book/HY1734/chapter/1knx0s5ltqbz9)

项目当前处于初始化阶段。

- [架构文档](ARCHITECTURE.md)记录设计原则、Monorepo 目录规划、首版技术栈与模块边界。
- [实施计划](docs/PLANS.md)记录首版范围、实施顺序和评估指标。
- [协作约定](AGENTS.md)说明开发、验证与交付方式。

## 使用 OpenSpec

仓库使用 OpenSpec 的 `spec-driven` 工作流，项目语言和上下文见[配置文件](openspec/config.yaml)。在新开发机上可用 `npm install -g @fission-ai/openspec@1.11.0` 安装与本仓库初始化时一致的 CLI。

在仓库根目录运行以下命令，可查看进行中的变更并校验全部规格与变更。

```sh
openspec list
openspec validate --all --strict
```

在 Codex 中打开本仓库后，可用 `$openspec-propose` 起草变更提案。`openspec/changes/` 保存提案、设计和任务，`openspec/specs/` 保存归档后生效的规格。
