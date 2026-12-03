"""把生成网页及其同目录素材整理为可离线运行的单个页面。

预览页面在隔离环境中运行，不读取数据根。素材只在登记时从本地读取一次，
之后随网页版本一起保存，源文件被修改或删除也不影响已保存的历史版本。
"""

import base64
import mimetypes
import re
from pathlib import Path

MAX_ENTRY_BYTES = 20 * 1024 * 1024
MAX_ASSET_BYTES = 10 * 1024 * 1024
MAX_TOTAL_BYTES = 40 * 1024 * 1024
MAX_ASSETS = 64

_ABSOLUTE = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|//|#)", re.I)
_STYLESHEET = re.compile(r"<link\b[^>]*>", re.I)
_SCRIPT = re.compile(
    r"<script\b([^>]*?)\bsrc\s*=\s*([\"'])(.*?)\2([^>]*)>\s*</script\s*>",
    re.I | re.S,
)
_ATTRIBUTE = re.compile(r"\b(src|poster)\s*=\s*([\"'])(.*?)\2", re.I)
_CSS_URL = re.compile(r"url\(\s*([\"']?)(.*?)\1\s*\)", re.I)


class BundleError(ValueError):
    pass


def bundle_html(entry, root):
    """读取入口 HTML，将同目录相对素材内联为 data URI 或内联代码。"""
    entry = Path(entry).resolve()
    root = Path(root).resolve()
    if entry.suffix.lower() not in (".html", ".htm"):
        raise BundleError("网页入口须为 HTML 文件。")
    if entry.stat().st_size > MAX_ENTRY_BYTES:
        raise BundleError("网页超过 20 MB。")
    try:
        text = entry.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        raise BundleError("网页须使用 UTF-8 编码。") from None
    budget = {"assets": 0, "bytes": 0}

    def asset(value, base):
        value = value.strip()
        if not value or _ABSOLUTE.match(value):
            return None
        candidate = (base / value).resolve()
        if candidate != root and root not in candidate.parents:
            return None
        if not candidate.is_file() or candidate.stat().st_size > MAX_ASSET_BYTES:
            return None
        if budget["assets"] >= MAX_ASSETS or budget["bytes"] + candidate.stat().st_size > MAX_TOTAL_BYTES:
            return None
        budget["assets"] += 1
        budget["bytes"] += candidate.stat().st_size
        return candidate

    def data_uri(path):
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        encoded = base64.b64encode(path.read_bytes()).decode("ascii")
        return f"data:{mime};base64,{encoded}"

    def css_urls(css, base):
        def replace(match):
            path = asset(match.group(2), base)
            return f"url({data_uri(path)})" if path else match.group(0)

        return _CSS_URL.sub(replace, css)

    def stylesheet(match):
        tag = match.group(0)
        if "stylesheet" not in tag.lower():
            return tag
        href = re.search(r"\bhref\s*=\s*([\"'])(.*?)\1", tag, re.I)
        if href is None:
            return tag
        path = asset(href.group(2), entry.parent)
        if path is None:
            # 目录外或不存在的本地样式不能留在页面里，避免预览再尝试读取。
            return "" if not _ABSOLUTE.match(href.group(2).strip()) else tag
        css = path.read_text(encoding="utf-8", errors="replace")
        return "<style>\n" + css_urls(css, path.parent) + "\n</style>"

    def script(match):
        before, _quote, src, after = match.groups()
        path = asset(src, entry.parent)
        if path is None:
            return "" if not _ABSOLUTE.match(src.strip()) else match.group(0)
        if "type=" in before.lower() and "javascript" not in before.lower():
            return match.group(0)
        code = path.read_text(encoding="utf-8", errors="replace")
        # 内联脚本不能用结束标签截断文档。
        code = re.sub(r"</script", r"<\\/script", code, flags=re.I)
        cleaned = re.sub(r"\b(?:integrity|crossorigin)\s*=\s*([\"']).*?\1", "", before, flags=re.I)
        return f"<script{cleaned}>\n{code}\n</script>"

    def attributes(match):
        name, quote, value = match.groups()
        path = asset(value, entry.parent)
        if path is None:
            return "" if not _ABSOLUTE.match(value.strip()) else match.group(0)
        return f"{name}={quote}{data_uri(path)}{quote}"

    text = _STYLESHEET.sub(stylesheet, text)
    text = _SCRIPT.sub(script, text)
    text = _ATTRIBUTE.sub(attributes, text)
    # 页面内 style 块中的相对资源同样需要随版本保存。
    text = re.sub(
        r"(<style\b[^>]*>)(.*?)(</style\s*>)",
        lambda match: match.group(1) + css_urls(match.group(2), entry.parent) + match.group(3),
        text,
        flags=re.I | re.S,
    )
    return text.encode("utf-8")
