import json

from .errors import UserError
from .storage import message


class WorkspaceContent:
    """工作区资源读取与展示请求，服务层仍负责消息提交和授权。"""

    def __init__(self, store, resources, providers, emit):
        self.store = store
        self.resources = resources
        self.providers = providers
        self.emit = emit

    def registered_table(self, id, version):
        from pathlib import PurePath
        from .table_preview import SUFFIXES

        if not self.resources.allowed(id, version):
            raise UserError("这份表格尚未关联到对话。")
        table = self.resources.metadata(id, version)
        if PurePath(table["name"]).suffix.lower() not in SUFFIXES or table["kind"] != "document":
            raise UserError("此资源不是可预览的 CSV 或 Excel 工作簿。")
        return table

    def open_workspace_content(self, text, target=None, kind="any", placement="temporary", assist=False):
        from .content_navigation import (KINDS, PLACEMENTS, URL, category, category_matches,
                                         http_url, known_targets, record, recorded_web_url, resource_view)

        if (not isinstance(text, str) or not 0 < len(text.strip()) <= 2048 or not isinstance(kind, str)
                or kind not in KINDS or not isinstance(placement, str) or placement not in PLACEMENTS):
            raise UserError("查看指令无效。")
        text = text.strip()
        if target is not None:
            if not isinstance(target, dict):
                raise UserError("打开目标无效。")
            if target.get("kind") == "web" and set(target) in ({"kind", "url"}, {"kind", "url", "source"}):
                url = http_url(target["url"])
                evidence = text
                remembered = None
                if "source" in target:
                    if type(target["source"]) is not int or target["source"] <= 0:
                        raise UserError("网页出处无效。")
                    with self.store.connect() as db:
                        row = db.execute(
                            "SELECT role,body,detail FROM message WHERE id=? AND status='完成' AND role IN ('用户','云仪')",
                            (target["source"],),
                        ).fetchone()
                    evidence = row["body"] if row else ""
                    remembered = recorded_web_url(row)
                if not url or (url != remembered and url not in [
                    m[0].rstrip(").]，。！？") for m in URL.finditer(evidence[:16000])
                ]):
                    raise UserError("只能打开指令或已保存对话中明确出现的链接。")
                selected = {"kind": "web", "url": url}
            elif target.get("kind") == "resource" and set(target) == {"kind", "id", "version"}:
                if not self.resources.allowed(target["id"], target["version"]):
                    raise UserError("该文件尚未关联到对话。")
                selected = resource_view(self.resources.metadata(target["id"], target["version"]))
            else:
                raise UserError("打开目标无效。")
            if not category_matches(kind, category(selected)):
                raise UserError("目标类型与指令不符。")
        else:
            from .content_navigation import select

            with self.store.connect() as db:
                candidates = known_targets(db, kind)
            if not candidates:
                return {"choices": [], "notice": "没有找到已有内容。可以输入链接，或从历史里选一个文件。"}
            if not assist:
                return {"choices": [{"target": view, "label": label, "source": source} for view, label, source, _created in candidates[:8]]}
            try:
                selected, placement = select(self.providers.answer_navigation, text, candidates, placement)
            except (UserError, ValueError, OSError):
                selected = None
            if not selected:
                return {"choices": [{"target": view, "label": label, "source": source} for view, label, source, _created in candidates[:8]]}
        with self.store.connect() as db:
            opened = record(db, text, selected)
        self.emit("timeline", {})
        return {"id": opened, "target": selected, "placement": placement}

    def plan_workspace_layout(self, text, placement):
        from .content_navigation import plan_layout

        return plan_layout(self.providers.answer_navigation, text, placement)

    def open_table_panel(self, id, block, text=None):
        from .components import current_detail
        from .panels import check_panel

        if type(id) is not int or type(block) is not int or block < 0:
            raise UserError("表格位置无效。")
        if text is not None and (not isinstance(text, str) or not 0 < len(text.strip()) <= 300):
            raise UserError("请输入有效的查看指令。")

        def contains_table(node):
            return node.get("type") == "table" or any(contains_table(child) for child in node.get("children", []))

        with self.store.connect() as db:
            row = db.execute("SELECT detail FROM message WHERE id=? AND role='云仪' AND status='完成'",
                             (id,)).fetchone()
            panels = current_detail(json.loads(row["detail"] or "{}")).get("components", []) if row else []
            if block >= len(panels) or not check_panel(panels[block]) or not contains_table(panels[block]["layout"]):
                raise UserError("找不到已保存的有效表格。")
            part = panels[block]
            if text is not None:
                message(db, "用户", text.strip(), detail={
                    "navigation": "table", "table_panel": {"id": id, "block": block, "title": part["title"]}})
        if text is not None:
            self.emit("timeline", {})
        return {"part": part}

    def preview_registered_table(self, id, version, sheet=0, months=0):
        from .table_preview import MAX_BYTES, preview

        table = self.registered_table(id, version)
        if table["size"] > MAX_BYTES:
            raise UserError("表格超过 8 MB 预览上限，可下载原文件。")
        return preview(table["name"], self.resources.read(id, version, length=MAX_BYTES), sheet, months)

    def resource_get(self, id, version=1, start=0, length=1024 * 1024):
        import base64

        chunk = 4 * 1024 * 1024
        if type(length) is not int or not 1 <= length <= chunk:
            raise UserError("单次资源读取须在 1 字节至 4 MB 之间。")
        if type(start) is not int or start < 0:
            raise UserError("资源读取位置无效。")
        if not self.resources.allowed(id, version):
            raise UserError("此资源尚未关联到对话消息。")
        metadata = self.resources.metadata(id, version)
        data = self.resources.read(id, version, start, length)
        return {
            "resource": {
                key: metadata[key]
                for key in ("id", "version", "kind", "name", "media_type", "size")
            },
            "content_base64": base64.b64encode(data).decode("ascii"),
        }
