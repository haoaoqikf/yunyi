## ADDED Requirements

### Requirement: 外站内嵌与外开相互独立

HTTP/HTTPS 网页 SHALL 默认交给应用内浏览视图，不随摆放方式改为系统浏览器。生成 HTML SHALL 继续在隔离资源预览中显示。只有用户明确请求外部浏览器时，才可使用现有受限外开入口。

#### Scenario: 外站并排后切换布局
- **WHEN** 用户打开明确的 HTTP/HTTPS 地址，并切换并排、上下或全宽
- **THEN** 继续沿用原内嵌视图；程序只调整位置、大小和可见性，不另起浏览器或重新导航
