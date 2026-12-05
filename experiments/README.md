# 按需发布验收

这里的脚本不进入日常自动回归。运行前先确认环境、账号和隔离数据目录。

- `providers/`：真实供应商的连接与问答、安装版真实问答、真实 ACP 委托。发布前需要验证真实服务时再运行。
- [`openui-comparison/`](openui-comparison/README.md)：复用原界面与固定数据的 OpenUI 三版视觉和交互对照；独立安装，不随桌面发包。
