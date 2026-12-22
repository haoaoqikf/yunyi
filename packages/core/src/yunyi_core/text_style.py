"""Shared bounded vocabulary for model-authored typography."""

TEXT_ROLES = ("title", "subtitle", "body", "metric", "caption", "source", "headline", "key_number")
TEXT_TONES = ("neutral", "muted", "accent", "positive", "negative", "warning", "caution", "adverse")
TEXT_SIZES = ("xs", "sm", "md", "lg", "xl", "2xl")
TEXT_EMPHASIS = ("subtle", "normal", "medium", "strong")

TEXT_STYLE_FIELDS = {
    "role": {"enum": list(TEXT_ROLES)},
    "tone": {"enum": list(TEXT_TONES)},
    "size": {"enum": list(TEXT_SIZES)},
    "emphasis": {"enum": list(TEXT_EMPHASIS)},
}
PANEL_TEXT_STYLE_FIELDS = {**TEXT_STYLE_FIELDS, "tone": {"enum": [*TEXT_TONES, "body", "strong"]}}

TEXT_STYLE_GUIDANCE = (
    "文字 role 可选 title（核心判断）、subtitle（小标题）、body（正文）、metric（已核验的短数字）、"
    "caption（图注）、source（来源）；只写 role 就能获得默认样式。"
    "需要覆盖时可选 tone=neutral/muted/accent/positive/negative/warning、"
    "size=xs/sm/md/lg/xl/2xl、emphasis=subtle/normal/medium/strong（仅字重）。"
    "短标题、指标和点题文字可增大；长正文保持正常大小。只有实际语义才用状态色；不要指定像素、色值或 CSS。"
)


def text_style(text, fields, *, panel=False, compact=None):
    """Drop unusable style hints, never the underlying text."""
    schema = PANEL_TEXT_STYLE_FIELDS if panel else TEXT_STYLE_FIELDS
    result = {key: fields[key] for key, spec in schema.items()
              if key in fields and fields[key] in spec["enum"]}
    if compact is None:
        compact = len(text.splitlines()) == 1 and len(text) <= 96
    role = result.get("role")
    if role in ("title", "subtitle", "headline") and (not compact or len(text) > 96):
        result.pop("role")
    if role in ("metric", "key_number") and (
        not compact or len(text) > 48 or not any(c.isdecimal() for c in text)
    ):
        result.pop("role")
    if not compact:
        result.pop("size", None)
        result.pop("emphasis", None)
    elif result.get("size") in ("xl", "2xl") and result.get("role") not in (
        "title", "headline", "subtitle", "metric", "key_number"
    ):
        result.pop("size")
    return result
