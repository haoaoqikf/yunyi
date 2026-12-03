## REMOVED Requirements

### Requirement: 本地任务受预算约束并可取消

**Reason**: 固定次数会提前中止仍可继续的任务。
**Migration**: 使用取消和实际运行错误结束任务。

## ADDED Requirements

### Requirement: 本地任务可继续运行和停止

云仪 SHALL 允许任务跨越固定模型请求或工具调用次数继续运行。用户取消后云仪 SHALL NOT 发起新的工具调用。任务遇到模型上下文超限时 SHALL 说明真实原因。

#### Scenario: 超过原先固定次数

- **WHEN** 已授权任务需要超过六次模型请求或十二次工具调用
- **THEN** 云仪继续执行直至任务完成、取消或遇到实际运行错误

#### Scenario: 执行中取消

- **WHEN** 用户停止正在执行的本地任务
- **THEN** 云仪停止发起新调用并记录终态，已发生的副作用保持真实记录
