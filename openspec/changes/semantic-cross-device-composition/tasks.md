## 1. Protocol and adapters
- [x] Add a versioned semantic graph and validation with existing component references.
- [x] Provide compatibility projection for legacy answer-page records, preserve original data and explicit reading requests.
- [x] Update AI generation guidance to prefer semantic relations instead of fixed geometry.

## 2. Adaptive renderer
- [x] Introduce shared wide, compact and narrow strategies with whole-answer candidate evaluation.
- [x] Use stable keyed units and existing components; measure actual geometry and verify severe imbalance.
- [x] Reorganize unambiguous independent labeled lists and detached headings without rewriting data.

## 3. Verification
- [x] Validate model declaration, bad declaration fallback and legacy content coverage.
- [x] Browser: same content and state across desktop, tablet and phone sizes.
- [ ] Live model and native Windows/Android acceptance (record environment limits separately).

验证记录：Python 55 项、前端 350 项、生产构建、严格 OpenSpec 校验通过；隔离 Chromium 使用新旧语义协议，在 1920 / 1024 / 800 / 390 CSS 像素宽度往返并重载历史，保留表格七条数据、排序和移动端记录顺序；二维构图五场景回归通过。模型真实请求受运行环境安全审核拦截，Windows WebView2 和 Android 真机未验收。新协议字段需要同时更新服务端和客户端；旧历史由新版本无损读取，不承诺未升级客户端接受新字段。

原生控件（输入/多选/日期/区间、联动图表与表格、键盘与提交）及 Markdown 表格/图片和原格式回归通过。

流式预留/最终填充、停止、手动移图/缩小/聚焦/恢复及复制阅读序回归通过；同一图文认知单元在宽屏并列、390px 顺读、回到宽屏时保留原图实例。最后一次构建与针对布局、消息、流式的 19 项前端复测通过。
