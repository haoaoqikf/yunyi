# 第三方组件

以下是随项目保留的声明，并不代表所有依赖都使用同一种许可证。

| 组件 | 已收录的声明 |
| --- | --- |
| shadcn/ui 源码衍生组件 | [MIT 许可证](../apps/desktop/public/third-party/shadcn-ui-MIT.txt) |
| React Flow（`@xyflow/react`） | [MIT 许可证](../apps/desktop/public/third-party/react-flow-MIT.txt)及[来源和版本](../apps/desktop/public/third-party/flow-libraries.txt) |
| elkjs | [EPL-2.0 许可证](../apps/desktop/public/third-party/elkjs-EPL-2.0.txt)及[来源和版本](../apps/desktop/public/third-party/flow-libraries.txt) |

桌面前端的 JavaScript 依赖见 [npm 锁文件](../package-lock.json)，Rust 宿主依赖见 [Cargo 锁文件](../apps/desktop/src-tauri/Cargo.lock)，Python 核心依赖见 [pyproject.toml](../packages/core/pyproject.toml) 与[开发依赖约束](../packages/core/requirements-dev.txt)。

源码仓库与 Windows 安装包不是同一份分发物。安装包还包含编译后的桌面界面、Rust 宿主和 PyInstaller 打包的 Python 伴随程序。发布安装包前，需按实际构建包含的版本与文件核对第三方声明，并在成品中保留各依赖要求分发的声明；不能把上表当作完整的安装包许可证清单。云仪自身源码的许可证和第三方组件的许可证是两回事。
