## Why

固定界面与模型生成界面通过不同的组件入口，出现同语义控件状态不一致、旧样式并存的问题。

## What Changes

统一使用仓库内适配的 shadcn/ui Radix 版作为通用界面。OpenUI 保留声明式编排和专用图表出口，Surface 继续管理资源、焦点、页码、草稿与持久比例。Resizable 管指针和键盘尺寸变更，不接管业务状态。删除被替代的 OpenUI 控件和旧样式，不新增第二套全局主题、协议分支或历史转换器。

## Capabilities

### Modified Capabilities

- `desktop-runtime`：通用控件统一，同时保留分栏比例和预览实例。
