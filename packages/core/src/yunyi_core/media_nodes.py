"""Bounded presentation primitives; resource references do not authorize reads."""
import re
from html.parser import HTMLParser

IMAGE_REF = r"^resource:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]{0,8}$"
ICON_NAMES = ("idea", "trend-up", "trend-down", "chart", "globe", "building", "factory",
              "chip", "shield", "settings", "file", "clock", "calendar", "target", "layers",
              "book", "users", "wallet", "calculator", "search", "link", "check", "warning",
              "info", "image", "sparkles", "arrow-right", "minus")
TONES = ("neutral", "muted", "accent", "positive", "negative", "warning")
MEDIA_GUIDANCE = (
    "可在任意布局中组合 image 和 icon：image.resource 必须使用本轮附件或已登记的 resource:UUID/版本，"
    "不猜引用、不用 URL/本地路径；alt 必填，caption 可选，size=sm/md/lg/full，aspect=auto/square/landscape/portrait，"
    "fit=contain/cover（默认完整显示）。icon.name 使用已登记语义名称（" + "/".join(ICON_NAMES) + "），"
    "size=xs/sm/md/lg/xl，tone=neutral/muted/accent/positive/negative/warning，label 为可选可读含义。"
    "图标不是操作按钮，不接受自定义 SVG；图标和关联文字可同一 row，不指定 share，避免一个小图标独占大列。图片已在组件内展示时不再重复 Markdown 链接。"
)

HTML_GUIDANCE = (
    "原生组件能表达时优先原生；特殊三维、Web Audio、Canvas 或自定义实验可用 HTML 逃生舱。"
    "先调用 create_web_artifact 登记完整自包含 HTML，for_panel=true，再用 html 节点在布局树引用真实 resource:UUID/版本。"
    "字段：title、summary、resource、mode=interactive/3d/audio、size=md/lg/full、aspect=auto/square/landscape/portrait。"
    "不要重复 Markdown 链接；图片、图标、图表和 HTML 可共同编排。页面默认无联网、无宿主权限，使用原生 Canvas/WebGL/Web Audio；"
    "内联 HTML 自动加载云仪设计系统：body 默认透明，外部标题、卡片和运行按钮由宿主提供，不重复做整页背景、导航或大标题。"
    "以下都是 CSS class，不是 HTML 标签。例如 <div class=\"yy-stack\"><span class=\"yy-metric\">0</span><button class=\"yy-primary\">加一</button></div>。以原生 HTML 标签保持键盘和辅助技术语义。通用排版、文字和控件优先用 yy-stack/yy-row/yy-grid/yy-card、yy-title/yy-heading/yy-text/yy-caption/yy-metric、"
    "yy-accent/yy-positive/yy-negative/yy-warning、yy-button/yy-primary；原生 button/input/select 自带基础样式，主按钮使用 class=\"yy-primary\"；不要自行重写 button、body、字体、控件色彩或全局卡片 CSS；自定义 CSS 仅控制特殊图形和局部布局。"
    "自定义图形用 var(--ink)、var(--muted)、var(--data-primary)、var(--data-bar-purple)、var(--data-grid)，"
    "Canvas/WebGL 使用 window.yunyiDesign.color('--data-primary') 解析颜色，并在 window 的 yunyi:theme 事件重绘，保留当前值；"
    "透明绘图区、流式自适应宽度、语义配色，避免自创全局色板；特殊场景背景放在 canvas 或内部元素，外层透明。若独立打开原始网页，JS 使用可选链和合理后备色，CSS 可用 var 的后备值。"
    "仅点击后启动音频，提供停止，限制动画工作量；离开时停止循环并释放资源。不使用 CDN、外部脚本、网络导航或任意宿主接口。"
)



# Reserved class names are not custom elements. Catch the common model
# confusion before registering a broken, non-keyboard-accessible artifact.
class _DesignTagParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.invalid = None

    def handle_starttag(self, tag, attrs):
        if tag in {"yy-stack","yy-row","yy-grid","yy-card","yy-title","yy-heading",
                   "yy-text","yy-muted","yy-caption","yy-metric","yy-accent",
                   "yy-positive","yy-negative","yy-warning","yy-button","yy-primary"}:
            self.invalid = self.invalid or tag


def invalid_html_design_tag(html: str) -> str | None:
    parser = _DesignTagParser()
    try:
        parser.feed(html)
        parser.close()
    except (ValueError, AssertionError):
        # This is a reserved-tag check, not a general HTML sanitizer.
        pass
    return parser.invalid


def _media_keys(parts, kind):
    keys = set()
    def walk(node):
        if not isinstance(node, dict):
            return
        if node.get("type") == kind:
            ref = node.get("resource")
            if isinstance(ref, str) and re.fullmatch(IMAGE_REF, ref):
                rid, version = ref.removeprefix("resource:").split("/")
                keys.add((rid, int(version)))
        for child in node.get("children", []):
            walk(child)
    for part in parts:
        walk(part.get("layout"))
    return keys


def image_keys(parts):
    return _media_keys(parts, "image")


def html_keys(parts):
    return _media_keys(parts, "html")


def referenced_html(parts, refs):
    keys = html_keys(parts)
    return [ref for ref in refs if ref["kind"] == "web" and (ref["id"], ref["version"]) in keys]


def referenced_images(parts, refs):
    keys = image_keys(parts)
    return [ref for ref in refs if ref["kind"] == "image" and (ref["id"], ref["version"]) in keys]


def merge_refs(base, extra):
    result = list(base)
    seen = {(ref["id"], ref["version"]) for ref in result}
    for ref in extra:
        key = (ref["id"], ref["version"])
        if key not in seen and len(result) < 32:
            result.append(ref)
            seen.add(key)
    return result
