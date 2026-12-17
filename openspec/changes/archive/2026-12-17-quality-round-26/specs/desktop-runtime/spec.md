## ADDED Requirements

### Requirement: CSV 筛选提交等待回执时只处理一次

CSV 工作台提交筛选后 SHALL 立即显示等待状态，同一次提交的重复点击或键盘事件 SHALL NOT 创建第二次请求。请求结束后可继续编辑与正常提交。

#### Scenario: 核心回执较慢

- **WHEN** 用户在第一次提交尚无回执时重复按 Enter
- **THEN** 仅应用一次筛选，正常显示加载和完成状态
