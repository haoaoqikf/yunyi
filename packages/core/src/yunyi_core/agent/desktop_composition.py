"""Constrained grid units for a desktop answer. Never executes CSS or code."""
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

READING = "$reading"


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
    "\n桌面2D构图：分析有多个互补证据，或需要主图与文字同屏时，用 relation=composition 和 placements 直接安排位置。"
    "横向12列、纵向最多6段，允许跨行和留空；主图跟用户重点，不按图数均分。需要对称比较时才同权。"
    "placements 每项为 item/col/span/row/rows，item 是完整图名；从1编号，span至少3，不相互重叠。"
    "有 takeaway、note 或 context 就给唯一的 $reading 位，可选 treatment=open/card。"
    "数组顺序是阅读与键盘顺序；短文紧贴所解释的图，长分析和来源留在构图之后。"
    "例如一张利润图占第1行1–8列并跨两段，右边第一段短解释、第二段现金流；另一张图在下一段，空格可留白。"
    "先定位置再交图数据，已有标注/配色/重点字段继续按数据语义选。纯文字直接回答。"
)


def desktop_viewport_guidance(viewport):
    if viewport is None:
        return ""
    return ("\n当前桌面主区可用尺寸（CSS 像素）："
            f"{viewport['width']} × {viewport['height']}。根据实际空间安排重点、轴字、长说明和留白；"
            "空间有限时用纵向分组或让关键图占更大宽度。")
