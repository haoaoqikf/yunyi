## ADDED Requirements

### Requirement: 后台感知遵循全局授权

后台采集 SHALL 在缺少全局授权覆盖时暂停并保留采集进度。

#### Scenario: 后台轮询缺少授权

- **WHEN** 已配置的 GitHub 来源定期轮询且缺少授权
- **THEN** 核心不发起采集或弹出授权卡，获授后从已有进度恢复
