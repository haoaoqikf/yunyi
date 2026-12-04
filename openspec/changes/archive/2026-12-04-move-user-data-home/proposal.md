## Why

将云仪的个人数据集中在用户主目录下，方便定位与备份。

## What Changes

- **BREAKING** 默认个人数据目录改为 `%USERPROFILE%\.yunyi`，保留显式目录覆盖。
- 本机升级时一次性迁移现有数据库和任务，验证新版后清理旧目录。

## Capabilities

### New Capabilities

### Modified Capabilities

- `desktop-runtime` 覆盖个人数据与桌面运行缓存的位置。

## Impact

涉及桌面启动、独立核心入口、Windows 安装验证和本机数据。
