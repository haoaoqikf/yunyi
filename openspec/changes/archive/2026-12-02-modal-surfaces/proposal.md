## Why

需要独立处理的两类交互现在都长在正文流里：凭据输入框会随滚动离开视野，删文件与跑命令的确认和普通写入看起来完全一样，用户很容易顺手点过。弹窗能力本身不复杂，难的是「什么时候该弹」——这条规则必须由核心决定，否则它迟早会退化成处处打断。

## What Changes

- `surface` 增加 `container`（`inline` / `modal`），由核心按实例类型与操作风险决定；模型与界面都不能指定。
- 新增弹窗宿主：同时最多一个，其余排队；关闭（含 Esc）不等于拒绝，实例回到原消息位置保持待处理。
- 弹窗只在实例仍可操作时出现；重启后不自动弹出；关闭后已输入的凭据值不残留。
- 核心增加承载策略表：不可逆审批（回收站删除、覆盖写入、命令执行）与凭据类配置进弹窗，其余保持内嵌。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `interaction-surfaces`: 新增「承载空间由核心决定」「弹窗独占且可排队」「关闭不等于拒绝」「弹窗的注意力与残留」四项要求。

## Impact

- 数据库迁移 `0008`：`surface` 增加 `container TEXT NOT NULL DEFAULT 'inline'`。
- 共享协议：`surface` 定义增加 `container`；无新增事件与请求。
- 核心：`surfaces/policy.py` 承载策略表；审批登记与配置登记时写入承载空间。
- 桌面：新增 `ModalHost`、队列、焦点与 Esc 处理；`SurfaceHost` 增加弹窗宿主；`ApprovalSurface` / `ConfigSurface` 复用同一视图。
- 测试：core 覆盖策略表与登记时的承载空间；desktop 覆盖队列、Esc 语义、默认焦点、重建后不弹与输入不残留；jsdom 需要为 `showModal` 补桩。
- 边界：不做多窗口、不做可拖动浮层、不做自定义动效。
