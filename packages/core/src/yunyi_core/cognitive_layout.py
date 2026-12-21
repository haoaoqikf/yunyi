"""Project validated visual semantics into the existing answer placement wire."""
import json
from collections import Counter

from pydantic import BaseModel, Field


class FigurePoint(BaseModel):
    title: str = Field(max_length=24)
    text: str = Field(max_length=120)


class FigureExplanation(BaseModel):
    takeaway: str = Field("", max_length=60, description="紧贴该图的一句短观点")
    note: str = Field("", max_length=180, description="解释图中证据怎样支持观点，不重复长正文")
    points: list[FigurePoint] = Field(default_factory=list, max_length=3, description="需要逐条解释图中分支或证据时，用 2～3 条有短标题的解读；简单图注留空")


def safe_label(value, limit):
    if not isinstance(value, str):
        return ""
    value = " ".join(value.split()).strip()
    # Never manufacture a Markdown/HTML control delimiter inside a marker.
    return value if 0 < len(value) <= limit and not any(char in value for char in "<>\x00") else ""


def explanation_fields(value):
    if not isinstance(value, dict):
        return {}
    fields = {key: text for key, width in (("takeaway", 60), ("note", 180))
              if (text := safe_label(value.get(key), width))}
    points = value.get("points")
    if isinstance(points, list) and 1 <= len(points) <= 3:
        valid = [{"title": title, "text": text} for entry in points if isinstance(entry, dict)
                 and (title := safe_label(entry.get("title"), 24))
                 and (text := safe_label(entry.get("text"), 120))]
        if valid:
            fields["points"] = valid
    return fields


def explained_marker(title, explanation, annotation=None):
    if not safe_label(title, 80) or not (fields := explanation_fields(explanation)):
        return ""
    data = {"figures": [title], "relation": "explain", **fields}
    if annotation:
        data["annotations"] = [{"figure": title, **annotation}]
    return "<!-- yunyi-figures: " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + " -->"


def prepend_units(body, parts, units, opening=""):
    """Use the exact same slot markers in streamed and finished replies."""
    titles = Counter(part.get("title") for part in parts)
    markers = [marker for title, value in units.items() if titles[title] == 1
               and (marker := explained_marker(title, value))]
    if not markers:
        return body, parts
    opening = safe_label(opening, 300)
    at = len(opening) if opening and (
        body == opening or body.startswith(opening + "\n")
    ) else 0
    marker_block = "\n\n".join(filter(None, (opening if not at else "", *markers)))
    insertion = ("\n\n" if at else "") + marker_block
    if not at or (at == len(body) and not body.endswith("\n")):
        insertion += "\n\n"
    return body[:at] + insertion + body[at:], [
        {**part, "after": offset + len(insertion) if offset >= at else offset}
        for part in parts for offset in (part.get("after",len(body)),)
    ]
