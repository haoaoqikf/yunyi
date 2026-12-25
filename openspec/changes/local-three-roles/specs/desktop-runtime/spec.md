## MODIFIED Requirements

### Requirement: 安装与本地启动

云仪 SHALL 提供 Windows x64 安装包，并在桌面启动时连接或带起随安装包分发的独立 Server 和 Worker。

#### Scenario: 在干净的 Windows 环境启动

- **WHEN** 用户在未安装 Python 或 Node.js 的 Windows x64 环境安装并打开云仪
- **THEN** 桌面界面加载安装包内的资源，并能从本地核心读取应用状态

### Requirement: 托盘常驻与恢复

云仪 SHALL 在关闭窗口时驻留托盘并继续后台采集。用户重新打开窗口或重启应用时，云仪 SHALL 展示本地保存的对话和事项。

#### Scenario: 关窗后收到变化

- **WHEN** 用户关闭窗口，后台任务返回符合投递条件的结果
- **THEN** 云仪继续采集，并可通过托盘重新打开界面查看该变化；托盘退出界面后独立 Server 与 Worker 仍可运行

#### Scenario: 退出后重新启动

- **WHEN** 用户退出云仪并重新启动
- **THEN** 客户端重新连接 Server 并恢复原对话、事项与已有后台任务，不重新启动已在执行的业务

### Requirement: 本地核心故障可见

云仪 SHALL 向用户显示本地核心启动或通信失败，并提供重新连接入口。

#### Scenario: 核心进程意外退出

- **WHEN** 本地核心运行中意外退出
- **THEN** 界面提示暂时无法继续，重新连接成功后恢复已有记录
