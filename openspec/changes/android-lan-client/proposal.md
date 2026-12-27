# Android 局域网客户端

## Why
手机与 Windows 应共享同一智能中枢的任务、历史、资源与生成式 UI，而非复制数据库或缩放桌面界面。

## What Changes
- Tauri Android 宿主复用 React 及协议，通过独立原生 TLS 传输访问 Server。
- 电脑明确开启实际私有 IPv4 监听；一次性二维码配对，设备凭据可撤销。
- 共享服务端历史和资源，按手机实际宽高重新渲染，保持原有桌面和本机 Web 接入。
- 首版不开放公网、远程中继、手机本地执行或主动推送。

- 同一 ARM64 Android 客户端默认输出体积优化的 Release 预览 APK，保留显式 Debug 入口和可复用的签名。
