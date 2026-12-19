## ADDED Requirements

### Requirement: 配置卡 Enter 走既有保存

在可提交的单行配置卡中，Enter SHALL 与选择当前保存操作一致；输入法组合、不可编辑或正在提交时不应误触发。

#### Scenario: 通过键盘填写目录配置

- **WHEN** 用户在可操作的配置输入框编辑完成并按 Enter
- **THEN** 经过现有安全和确认步骤提交，禁止提交时不会发送变更
