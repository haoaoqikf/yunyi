"""Bounded presentation primitives; resource references do not authorize reads."""
import re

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


def image_keys(parts):
    keys = set()
    def walk(node):
        if not isinstance(node, dict):
            return
        if node.get("type") == "image":
            ref = node.get("resource")
            if isinstance(ref, str) and re.fullmatch(IMAGE_REF, ref):
                rid, version = ref.removeprefix("resource:").split("/")
                keys.add((rid, int(version)))
        for child in node.get("children", []):
            walk(child)
    for part in parts:
        walk(part.get("layout"))
    return keys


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
