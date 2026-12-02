# 配置

云仪只保留一个常驻配置界面：模型配置。其余配置在对话中说明即可完成，需要决定时呈现临时的确认界面，内嵌在对话位置或单独弹出。模型配置是启动助理的入口，对话是使用助理的统一入口，动态界面是对话能力的延伸。

## 问答模型

在「供应商管理」中添加或编辑连接配置。当前问答的下拉框只列出已保存的供应商及其模型，保存供应商不会切换原有默认模型。连接测试使用弹窗内的草稿和第一个模型，不写入配置或密钥。已有密钥仅在接口类型和地址不变时保留。

新模型的上下文窗口默认 256 K。K 以 1024 Token 为单位，M 以 1000000 Token 为单位，切换单位时保留实际 Token 数。

供应商预设采用 [DeepSeek API](https://api-docs.deepseek.com/guides/web_search)、[阿里云百炼中国内地](https://www.alibabacloud.com/help/zh/model-studio/regions/)、[火山方舟北京](https://console.volcengine.com/ark/region%3Acn-beijing/docs/base-url-and-authentication) 与 [OpenCode Go Chat Completions](https://opencode.ai/docs/console/harnesses/) 的接口地址。账户使用不同地域或套餐时可在高级设置修改地址。

## 配置项清单

配置项是代码声明而不是数据驱动，随能力一起发布与评审。清单位于 `packages/core/src/yunyi_core/config.py`，新增能力必须先把配置项登记进去，才能被对话修改。

| 标识 | 名称 | 影响面 | 表单 | 存放位置 |
| --- | --- | --- | --- | --- |
| `local_workspace` | 本地工作目录 | 边界 | 目录 | `settings.workspace` |
| `github_repo` | GitHub 授权仓库 | 边界 | 文本 | `settings.repo` |
| `github_token` | GitHub 只读凭据 | 边界 | 安全输入 | 系统凭据存储 |
| `acp_adapter` | ACP 适配器 | 边界 | 路径 | `settings.adapter` |

## 影响面与确认强度

影响面由清单声明，不由模型判断，避免被提示注入绕过。

| 影响面 | 确认强度 | 适用 |
| --- | --- | --- |
| `answer` | 直接生效 | 只影响本次回答的调整 |
| `long_term` | 对话内确认一次 | 长期生效、可撤销、不碰凭据与边界 |
| `boundary` | 动态界面确认，单独可撤销 | 凭据、外部服务、目录边界、权限 |

当前四项配置都属于 `boundary`，因此都经对话内的动态界面完成。

## 凭据通道

凭据值由界面直接提交核心并写入 Windows 凭据管理器。它不出现在发给模型的请求、工具参数、审批记录、交互实例记录或对话消息中；模型只能读到「已配置 / 未配置」。

- 界面提交走 `config.secret`，普通值走 `config.submit`。
- 两条通道按清单里的 `secret` 标记互斥，走错会被拒绝。
- 用户把密钥直接粘贴进对话时，云仪不把它写入凭据存储，并说明该消息已留在对话记录里。

## 审计与撤销

每次写入经过同一入口完成校验、写入与生效，并记录发起方、时间、旧值与新值（`config_change` 表）。

- 校验失败不改变任何已有配置。
- `config.undo` 按记录恢复旧值，凭据类变更不支持撤销，改为重新填写或清除。
- 配置实例 60 分钟未填写即过期，避免旧意图被事后套用。

## 分期

本变更建立权威层并迁移首批配置。以下能力需要先设计能力本身，各自另开变更：

1. 定时任务：任务定义（时间表达、失败重试、与提醒的关系）。
2. 主动感知策略：当前只有固定 60 秒轮询与关注事项，策略尚无可表达的对象。
3. 持久授权策略：把逐次确认改为可记忆的授权，属安全边界变更。

## 验证

- `packages/core/tests/test_config.py`：清单完整性、校验、留痕、撤销、凭据不入库、迁移升降级。
- `packages/core/tests/test_config_surface.py`：配置实例的登记、提交、取消、过期，凭据两条通道互斥，值不出现在模型请求与时间线中。
- `packages/core/tests/test_stdio.py`：按 JSON 行协议帧验证 `config.list`、`config.submit`、`config.undo` 可被界面按同名方法调用。
- `apps/desktop/tests/config.test.tsx`：安全输入、目录提交、终态失效、核心离线时仍显示模型配置。
- `scripts/serve-config-provider.py` 与 `scripts/verify-config.cjs`：安装版验收用的假供应商与桌面驱动，覆盖凭据输入、目录授权与设置页收窄三条检查。

桌面安装包验收已在 `yunyi-e2e.exe` 上完成：把新核心覆盖到宿主旁的资源目录，经 WebView2 调试端口把前端替换为最新构建，`scripts/verify-config.cjs` 的 11 项检查全部通过——配置卡出现在触发它的消息下、凭据走安全输入框、完成后不可再操作、凭据值不出现在界面记录里、提交后待确认提示消失、设置页不再提供四项配置且仍保留模型配置。

数据库复核同一轮验收：两条变更记录分别为「未配置 → 已配置」与「空 → 目录路径」，`message`、`surface`、`config_change`、`agent_step`、`approval` 五张表都不含提交的凭据明文。
