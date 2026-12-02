# decision-confirmation Specification

## Purpose
在持续对话中收集用户对具体操作和方案的决定，让模型能主动询问，也让执行入口能够强制执行用户设定的确认规则。

## Requirements

### Requirement: 通用决策确认

云仪 SHALL 提供可信交互以确认操作或选择方案。确认 SHALL 绑定任务、操作与参数，用户明确设置的确认规则 SHALL 在受控执行入口检查。

#### Scenario: 操作参数改变

- **WHEN** 待执行操作的目标或参数在确认后发生改变
- **THEN** 原决定无法用于变更后的操作

#### Scenario: 用户选择方案

- **WHEN** 用户在可信组件选择方案
- **THEN** 该选择送回原任务，执行授权状态保持原样
