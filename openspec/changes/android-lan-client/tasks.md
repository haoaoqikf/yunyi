# 实施与验收

- [x] 独立 TLS 局域网入口、一次性配对、设备级授权和撤销、持久去重。
- [x] Android 宿主源码、原生传输、扫码/凭据保护及共享 React UI。
- [x] 真实进程 TLS、事件、历史、Worker 和授权回归（沙箱中使用回环测试网段）。
- [x] 生产 Android UI Chromium 宿主边界测试：390px 图表、双端历史、真实 TLS 与真实 DeepSeek/Worker。
- [ ] Android ARM64 APK 构建及安装验证（Rust ARM64 编译成功，Gradle 依赖下载与真机仍需验收）。
- [ ] Windows 原生与 Android 真机同 Wi-Fi 配对、键盘/图表、掉线恢复及历史同步验收。
