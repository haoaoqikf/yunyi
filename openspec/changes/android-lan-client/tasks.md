# 实施与验收

- [x] 独立 TLS 局域网入口、一次性配对、设备级授权和撤销、持久去重。
- [x] Android 宿主源码、原生传输、扫码/凭据保护及共享 React UI。
- [x] 真实进程 TLS、事件、历史、Worker 和授权回归（沙箱中使用回环测试网段）。
- [x] 生产 Android UI Chromium 宿主边界测试：390px 图表、双端历史、真实 TLS 与真实 DeepSeek/Worker。
- [ ] Android ARM64 真机安装与验收（ARM64 调试 APK 已构建；真机安装与验收待完成）。
- [ ] Windows 原生与 Android 真机同 Wi-Fi 配对、键盘/图表、掉线恢复及历史同步验收。

- [x] Android 默认构建切换为 ARM64 Release；添加体积优先编译、签名配置、分项统计及独立 Debug 入口。
- [ ] 对比用户已有 Debug APK 和新 Release APK 的真实文件占用，验收 APK 签名、真机覆盖升级及全部移动端能力（待 Android 构建/设备环境）。
