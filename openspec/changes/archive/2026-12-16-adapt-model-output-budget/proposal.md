## Why

固定输出额度和基于图形展示方式关闭思考，让复杂工作台在交付第一个图之前失败。

## What Changes

- 按用户配置的模型总窗口装配上下文，去除固定工具占比及默认输出限额。
- DeepSeek V4 思考默认开启；逐图交付，可恢复被截断的模型步骤。

## Impact

- Affected specs: model-providers
- Affected code: 供应商、Agent、视觉交付和设置
