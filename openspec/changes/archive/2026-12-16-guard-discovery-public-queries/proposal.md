## Why
公开搜索查询被按订阅词表裁剪。订阅不覆盖的主题会丢失实体或年份，尚未发送的查询可能被缓存为已检查无结果。

## What Changes
- 公开主题自行生成查询；本地规则和独立无工具审核只决定发出整条或拒绝，不改写查询。
- 区分拦截、临时故障和真正的空结果，并让旧策略缓存不拦新探索。
- 保留证据校验、忽略记录、展示层、两小时兜底和后台任务规则。

## Impact
- Affected specs: discovery
- Affected code: discovery_explore.py、discovery.py 和发现回归夹具
