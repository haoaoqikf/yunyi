"""仅把用户明确请求的已登记对话面板交给桌面放置；不创建交互或执行业务动作。"""

import json
import re
from dataclasses import dataclass

from .components import current_detail
from .panels import check_panel

_PLACE = re.compile(
    r"(?:请(?:帮我)?|帮我)?\s*"
    r"(?:(?:把|将)\s*(?:(?:刚才|前面|之前|上一个|上一张|那张|这张|这个|那份|这份)的?\s*)?"
    r"(?P<target>对比(?:图|表|面板|结果)?|比较(?:图|表|面板|结果)?|图表|图|面板|[「“][^」”\n]{1,120}[」”])\s*)?"
    r"(?:放|移|打开|在右侧打开|在右边打开|显示|展示)(?:(?:到|在)?\s*右(?:边|侧)(?:面板|区域)?(?:显示|展示)?)?"
)
_DESTINATION = re.compile(r"右(?:边|侧)")
_GENERATE = re.compile(
    r"^(?:请(?:帮我)?|帮我)?\s*(?:再|先)?\s*"
    r"(?:对比|比较|做(?:个|一[个张份])?|画(?:个|一[个张])?|生成|绘制|制作|创建|给我(?:做|画|生成|对比|比较))"
)
_SEPARATE = re.compile(r"[,，。；;\n]+\s*")
_NON_COMMAND = re.compile(
    r"[?？`]|(?:不要|别|不必|不用|无需|不是要|能否|可不可以|为什么|是否)[^，,。；;\n]{0,30}(?:放|摆|移|打开|显示|展示)[^，,。；;\n]{0,10}右[侧边]"
)
_COMPARE = re.compile(r"对比|比较|对照|\b(?:compare|comparing|comparisons?|comparative|vs)\b", re.I)


@dataclass(frozen=True)
class Placement:
    target: str
    content: str | None = None


def requested_placement(text):
    if not isinstance(text, str) or len(text) > 1800 or _NON_COMMAND.search(text):
        return None
    text = text.strip().rstrip("。！! ")
    segments = _SEPARATE.split(text)
    command = segments[-1]
    match = _PLACE.fullmatch(command)
    if match is None or not _DESTINATION.search(command):
        return None
    target = (match["target"] or "").strip()
    if len(segments) == 1:
        return Placement(target) if target else None
    content = text[:len(text) - len(command)].rstrip("，,。；;\n ")
    # 右侧后缀只负责位置。前段必须明显是在要求产出，而非转述命令、问格式或引用旧指令。
    if not content or not _GENERATE.match(content):
        return None
    if not target:
        target = "对比" if _COMPARE.search(content) else "面板"
    return Placement(target, content)


def _contains_graph(node):
    return node.get("type") in {"chart", "diagram"} or any(
        _contains_graph(child) for child in node.get("children", [])
    )


def _matches(panel, target, question, eligible_count):
    title = panel["title"]
    if target[0] in "「“":
        return title.strip().casefold() == target[1:-1].strip().casefold()
    if target.startswith(("对比", "比较")):
        return bool(_COMPARE.search(title) or eligible_count == 1 and _COMPARE.search(question))
    if target in {"图", "图表"}:
        return _contains_graph(panel["layout"])
    return target == "面板"


def target_panel(db, item, target, *, reply=None):
    if not target:
        return None
    # 短范围内找当前事项真实存在的助手回复。显式生成只允许命中这一轮的正式回复。
    rows = db.execute(
        """SELECT a.id,a.detail,q.body AS question
           FROM message AS a JOIN message AS q ON q.id=a.reply_to
           WHERE a.role='云仪' AND a.status='完成' AND a.item IS ?
             AND q.role='用户' AND q.status='完成' AND (? IS NULL OR a.id=?)
           ORDER BY a.id DESC LIMIT 12""",
        (item, reply, reply),
    )
    for row in rows:
        try:
            detail = json.loads(row["detail"] or "{}")
        except ValueError:
            continue
        if not isinstance(detail, dict):
            continue
        panels = [(index, panel) for index, panel in enumerate(current_detail(detail).get("components", []))
                  if check_panel(panel)]
        eligible = [(index, panel) for index, panel in panels
                    if _matches(panel, target, row["question"], len(panels))]
        if len(eligible) > 1:
            # 同一回复存在多个可能目标时不猜测，用户可给出标题。
            return None
        if eligible:
            index, panel = eligible[0]
            return {"kind": "panel", "message": row["id"], "block": index, "title": panel["title"]}
    return None
