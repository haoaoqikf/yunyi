# 统一对话回答版式和明确任务目标

## Why
用户指定路径却被退回主目录；回复生成时显示 Markdown 源码，图、正文和图题错列。对话既需要连续可读，也需要按用户给出的真实目标执行，只呈现完成态无法满足实际使用。

## What Changes
- 将用户明确指定的路径作为本轮目标，再按操作独立校验权限；只读分析不改变默认路径。
- 使用同一套 Markdown 排版呈现生成中、最终和历史回答。对话图文共享读取列和视觉变量。

## Capabilities
### Modified Capabilities
- `local-execution`：显式本地读取范围及失败反馈。
- `rich-replies`：Markdown 流式呈现及统一版式。

## Impact
Python 任务目标解析、工具范围、桌面回复渲染、视觉规范和验收场景。
