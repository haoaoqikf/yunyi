## ADDED Requirements

### Requirement: PDF 页码与可读页面一致

翻页加载期间，PDF 预览 SHALL 区分目标页和已经显示的画面，避免继续呈现上一页为目标页。

#### Scenario: 下一页尚未绘制完成

- **WHEN** 用户切换到另一页且渲染尚未完成
- **THEN** 进入该目标页的加载状态，旧画面不会被表示为新页内容；完成后展示对应页
