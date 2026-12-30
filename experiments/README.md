# 按需发布验收

这里的脚本不进入日常自动回归。运行前先确认环境、账号和隔离数据目录。

- `providers/`：真实供应商的连接与问答、安装版真实问答、真实 ACP 委托。发布前需要验证真实服务时再运行。

## 前台检索的受控对照

用同一个[测试脚本](web/benchmark-pipeline.py)，分别将旧版及新版仓库的核心源码设为 PYTHONPATH。脚本调用实际批量工具；替换模型响应与公网延时，不需要凭据。

```bash
PYDANTIC_AI_NO_BANNER=1 PYTHONPATH=/path/to/baseline/packages/core/src \
  python experiments/web/benchmark-pipeline.py 5
PYDANTIC_AI_NO_BANNER=1 YUNYI_BENCH_MINIMUM=1 PYTHONPATH=packages/core/src \
  python experiments/web/benchmark-pipeline.py 5
```

四个样例：健康三路、首选站拒绝、可重叠的慢读取、同一事实的三种备选查询。JSONL 分开记录第一篇正文、工具及受控应答完成时刻、事实与来源覆盖、读取请求数、模型轮数。单事实样例两端核对同一事实；新版主动减少冗余正文数，不能用于比较三份独立证据的完成时间。
