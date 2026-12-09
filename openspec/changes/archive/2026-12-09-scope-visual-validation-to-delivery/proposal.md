## Why
解释图表能力时提到滑杆会误触发生成校验，导致本已成功展示的两张表被整条标记为失败。

## What Changes
- 以用户明确请求和模型已提交的组件结构作为交付依据，不从回复说明文字推断控件义务。
- 实际缺失的组件仍补救，部分失败在缺失位置提示并保留已有组件。

## Impact
- Affected specs: interface-panels
- Affected code: Python 交互面板校验、Chromium 端到端用例；不修改展示协议。
