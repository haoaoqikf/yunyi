## Context

复用 Python 本地核心、SQLite、PowerShell、全局授权与桌面通知。

## Goals / Non-Goals

业务代码由外部任务目录承载，核心运行登记的版本。

## Decisions

任务和运行记录持久化。间隔任务与按日任务共享启动和投递流程。任务目录组织文件，PowerShell 使用当前用户权限。

## Risks / Trade-offs

休眠时没有本机调度。外部数据访问取决于用户授权。
