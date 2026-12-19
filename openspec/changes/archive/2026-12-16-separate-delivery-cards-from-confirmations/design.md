## Context

`file-delivery` 卡片依靠 `actions` 投影保留目录定位按钮，此前用 `待确认` 状态同时表达“可操作”和“等待用户决定”。前端 `requiresDecision` 以“待确认且有动作”判断确认单，导致历史文件卡永久进入等待确认列表并置 `decisionPending` 为真。

## Decisions

- 文件交付实例创建时直接写为 `已完成`；`Surfaces.actions` 对 `origin=file-delivery` 且 `reveal=true` 的文件卡独立投影 `reveal`，不再要求状态为待确认。`show_file` 的普通文件卡仍不投影动作。
- `Service.act` 在处理文件卡时先校验动作、版本与投影结果，再执行目录定位，因此已结束的交付卡仍可重复定位已保存文件。
- 新增迁移 `0028_settle_file_delivery` 将既有 `待确认` 的文件交付记录收敛为 `已完成`，填写 `decided` 并递增版本，保留 payload 与资源引用。
- 前端 `requiresDecision` 改为确认类型白名单：`approval`、`decision`、`config`、`execution_trust`，并保留授权只读状态的排除。文件卡与任务概览不再占用待确认。

## Risks

- 旧客户端读取新核心返回的已结束文件卡时，会按已结束实例渲染且不展示动作；旧客户端仍无法定位目录，但不会产生错误操作。桌面与核心随同一安装包更新。
- 迁移只收敛文件交付记录，不触碰其他待确认实例。
