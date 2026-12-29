"""Constrained grid units for a desktop answer. Never executes CSS or code."""
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

READING = "$reading"
Skeleton = Literal["reading", "focus", "comparison", "evidence", "overview", "radial"]


def skeleton_placements(skeleton, titles, *, reading, share=None):
    """Resolve named semantic regions. The model orders figures by their role."""
    n = len(titles)
    if not 1 <= n <= 3:
        return None

    def cell(item, col, span, row, rows=1, treatment=None):
        return CompositionCell(item=item, col=col, span=span, row=row, rows=rows, treatment=treatment)

    if skeleton == "reading":
        sequence = ([READING] if reading else []) + titles
        cells = [cell(item, 1, 12, i) for i, item in enumerate(sequence, 1)]
    elif skeleton == "focus":
        w = share or 8
        rows = max(1, n - 1 + int(reading))
        cells = [cell(titles[0], 1, w, 1, rows)]
        if reading:
            cells.insert(0, cell(READING, w + 1, 12 - w, 1))
        cells += [cell(title, w + 1, 12 - w, i + int(reading)) for i, title in enumerate(titles[1:], 1)]
    elif skeleton == "comparison" and n >= 2:
        w = 12 // n
        cells = [cell(title, 1 + i * w, w, 1) for i, title in enumerate(titles)]
        if reading:
            cells.append(cell(READING, 1, 12, 2))
    elif skeleton == "evidence" and reading:
        w = share or 7
        cells = [cell(READING, 1, w, 1), cell(titles[0], w + 1, 12 - w, 1)]
        if n == 2:
            cells.append(cell(titles[1], 1, 12, 2))
        if n == 3:
            cells += [cell(titles[1], 1, 6, 2), cell(titles[2], 7, 6, 2)]
    elif skeleton == "overview" and n >= 2:
        widths = [7, 5] if n == 2 else [6, 3, 3]
        cells = [cell(READING, 1, 12, 1)] if reading else []
        col = 1
        for title, width in zip(titles, widths, strict=True):
            cells.append(cell(title, col, width, 1 + int(reading)))
            col += width
    elif skeleton == "radial" and n >= 2 and reading:
        cells = [cell(READING, 5, 4, 1, treatment="card"),
                 cell(titles[0], 1, 4, 1), cell(titles[1], 9, 4, 1)]
        if n == 3:
            cells.append(cell(titles[2], 3, 8, 2))
    else:
        return None
    return checked_placements(cells, titles, reading=reading)


class CompositionCell(BaseModel):
    item: Annotated[str, StringConstraints(min_length=1, max_length=80)] = Field(description="确切图名或短文区域 $reading")
    col: Annotated[int, Field(strict=True, ge=1, le=10)] = Field(description="横向起始列，12 列，首列为 1")
    span: Annotated[int, Field(strict=True, ge=3, le=12)] = Field(description="横跨列数，不超出第 12 列")
    row: Annotated[int, Field(strict=True, ge=1, le=6)] = Field(description="纵向起始区段，首段为 1")
    rows: Annotated[int, Field(strict=True, ge=1, le=4)] = Field(description="纵向跨区段数，不超出第 6 段")
    treatment: Literal["open", "card"] | None = Field(None, description="只用于 $reading，开放文字或轻卡片")


def checked_placements(placements, titles, *, reading):
    """Keep the author's order, empty cells and relative weights; reject overlap."""
    expected = set(titles)
    if len(expected) != len(titles) or READING in expected:
        return None
    if reading:
        expected.add(READING)
    if not placements or len(placements) != len(expected):
        return None
    used = set()
    for p in placements:
        if (p.item not in expected or p.col + p.span > 13 or p.row + p.rows > 7
                or (p.treatment is not None and p.item != READING)):
            return None
        expected.remove(p.item)
        area = {(x, y) for x in range(p.col, p.col + p.span) for y in range(p.row, p.row + p.rows)}
        if used.intersection(area):
            return None
        used.update(area)
    return [p.model_dump(exclude_none=True) for p in placements]


DESKTOP_COMPOSITION_GUIDANCE = (
    "\n按用户的认知目标组织语义：重点证据标 primary，比较对象建立 comparison 关系，观点和证据、图与解释应有明确关系。"
    "首句直接给可核实判断，图旁说明不重复后续分析。仅有趋势数据时交代缺少的证据，不把同现变化写成原因。"
    "长分析按实质主题分节，保持阅读顺序。用 answer_page.semantic 表达整页结构与内容权重；不要指定列数和左右位置。"
    "section.figures 仍绑定对应图表；旧 skeleton/placements 仅用于明确要求固定版式的历史兼容场景。"
    "短结论先交，在同次生成中先交 sections 后交 charts，不重复提交数据。"
)


def desktop_viewport_guidance(viewport):
    if viewport is None:
        return ""
    device = "当前手机主区" if viewport.get("device") == "mobile" else "当前桌面主区可用尺寸"
    return (f"\n{device} {viewport['width']} × {viewport['height']} CSS 像素。"
            "优先表达核心信息，保持组件标签与单位清晰、认知单元完整；语义内容和关系可跨设备复用。"
            "布局引擎依据实际可用空间生成坐标，不随设备改变数据、删节解释或指定固定行列。")
