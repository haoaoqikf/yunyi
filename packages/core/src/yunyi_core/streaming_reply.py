"""为进行中的回答投影可读正文和已校验的组件。最终回复仍由 parse_reply 解析。"""

import json
import re
from dataclasses import dataclass
from io import StringIO

from .replies import (
    LITERAL_REQUEST,
    MAX_COMPONENTS,
    REPLY_FIELDS,
    accepted,
    is_reply_envelope,
    merged,
    joined_sections,
    place,
    readable_unicode,
    reply_page_declaration,
)


@dataclass
class _Frame:
    value: dict | list
    path: tuple
    want: str
    key: str = ""

    def next_path(self):
        return (
            *self.path,
            self.key if isinstance(self.value, dict) else len(self.value),
        )


class _Envelope:
    """容器关闭才交给上层，正在生成的行、坐标或步骤不会进入快照。"""

    def __init__(self, opening):
        self.root = {} if opening == "{" else []
        self.stack = [
            _Frame(self.root, (), "key/end" if opening == "{" else "value/end")
        ]
        self.string = None
        self.reading_field = None
        self.escape = ""
        self.high_surrogate = None
        self.atom = []
        self.invalid = False
        self.cards = []
        self.cards_dirty = False

    def _accept(self, value):
        frame = self.stack[-1]
        if isinstance(frame.value, list):
            frame.value.append(value)
        else:
            frame.value[frame.key] = value
        frame.want = "comma/end"
        # 只在卡片的元数据、完整条目或整个组件就绪时触发重新校验。
        path = frame.path
        if not path or (
            path[0] in ("components", "component")
            and (
                len(path) <= (3 if path[0] == "components" else 2)
                or ("layout" in path and (len(path) <= 7 or path[-1] == "children"))
            )
        ):
            self.cards_dirty = True

    def _string_char(self, ch, frame):
        if self.escape:
            self.escape += ch
            if self.escape.startswith("\\u") and len(self.escape) < 6:
                return
            ch = json.loads('"' + self.escape + '"')
            self.escape = ""
        elif ch == "\\":
            self.escape = ch
            return
        elif ch == '"':
            if self.high_surrogate is not None:
                self.string.write("�")
                self.high_surrogate = None
            value = self.string.getvalue()
            self.string = None
            self.reading_field = None
            if frame.want in ("key", "key/end"):
                frame.key, frame.want = value, "colon"
            else:
                self._accept(value)
            return
        elif ord(ch) < 32:
            raise ValueError

        code = ord(ch)
        if self.high_surrogate is not None:
            if 0xDC00 <= code <= 0xDFFF:
                self.string.write(
                    chr(0x10000 + (self.high_surrogate - 0xD800) * 1024 + code - 0xDC00)
                )
                self.high_surrogate = None
                return
            self.string.write("�")
            self.high_surrogate = None
        if 0xD800 <= code <= 0xDBFF:
            self.high_surrogate = code
            return
        elif 0xDC00 <= code <= 0xDFFF:
            ch = "�"
        self.string.write(ch)

    def consume(self, ch):
        frame = self.stack[-1]
        if self.string is not None:
            self._string_char(ch, frame)
            return
        if self.atom:
            if ch not in " \t\r\n,}]":
                self.atom.append(ch)
                return
            self._accept(json.loads("".join(self.atom)))
            self.atom.clear()
        if ch in " \t\r\n":
            return
        if ch in "}]":
            is_object = isinstance(frame.value, dict)
            if (ch == "}") != is_object or not frame.want.endswith("/end"):
                raise ValueError
            self.stack.pop()
            if self.stack:
                self._accept(frame.value)
            return
        if frame.want == "colon" and ch == ":":
            frame.want = "value"
        elif frame.want == "comma/end" and ch == ",":
            frame.want = "key" if isinstance(frame.value, dict) else "value"
        elif ch == '"' and frame.want in ("key", "key/end", "value", "value/end"):
            self.string = StringIO()
            self.reading_field = (
                frame.key if not frame.path and frame.key in ("body", "tail") and frame.want == "value" else None
            )
        elif frame.want in ("value", "value/end"):
            if ch in "[{":
                # 有效组件的最深路径是单行中的数据。超深的普通 JSON 留给最终解析。
                if len(self.stack) >= 16:
                    raise ValueError
                self.stack.append(
                    _Frame(
                        {} if ch == "{" else [],
                        frame.next_path(),
                        "key/end" if ch == "{" else "value/end",
                    )
                )
            elif ch in "-0123456789tfnNI":
                # 与最终 JSONDecoder 一样接收 NaN/Infinity，再由组件校验局部剔除；
                # 不能让一个无效数值冻结整个封套，吞掉后面的有效组件或正文。
                self.atom.append(ch)
            else:
                raise ValueError
        else:
            raise ValueError

    def text_field(self, field):
        value = self.string.getvalue() if self.reading_field == field else self.root.get(field, "")
        return value if isinstance(value, str) else ""

    @staticmethod
    def _container_prefix(root, path, frames, *, composed=False, depth=0):
        """Read only complete nested leaves. Open containers may supply the
        next prefix, but never a half-written slider, expression or graph."""
        array = frames.get((*path, "children"))
        if not array or not isinstance(array.value, list):
            return root
        children = list(array.value)
        next_path = (*path, "children", len(children))
        upcoming = frames.get(next_path)
        composed = composed or root.get("type") == "row" and "share" in root
        if (upcoming and depth < 6 and isinstance(upcoming.value, dict)
                and upcoming.value.get("type") in {"row", "vstack", "grid", "group"}
                and (composed or upcoming.value.get("type") == "row" and "share" in upcoming.value)):
            nested = _Envelope._container_prefix(dict(upcoming.value), next_path, frames,
                                                composed=composed, depth=depth + 1)
            if nested.get("children"):
                children.append(nested)
        return {**root, "children": children}

    def snapshot(self):
        body = self.text_field("body")
        if self.cards_dirty:
            self.cards_dirty = False
            open_frames = {frame.path: frame for frame in self.stack}
            collection = open_frames.get(("components",))
            if collection and isinstance(collection.value, list):
                complete = collection.value
                path = ("components", len(complete))
            elif "components" in self.root:
                complete, path = self.root["components"], None
            else:
                part = self.root.get("component")
                complete, path = ([part] if part else []), ("component",)
            candidates = complete[:MAX_COMPONENTS] if isinstance(complete, list) else []
            if len(candidates) < MAX_COMPONENTS and path in open_frames:
                current = open_frames[path].value
                if isinstance(current, dict):
                    current = dict(current)
                    if current.get("type") == "panel" and "layout" not in current:
                        layout = open_frames.get((*path, "layout"))
                        if layout and isinstance(layout.value, dict):
                            root = self._container_prefix(dict(layout.value), (*path, "layout"), open_frames)
                            for field in ("rows", "items"):
                                frame = open_frames.get((*path, "layout", field))
                                if frame and isinstance(frame.value, list):
                                    root[field] = list(frame.value)
                            if root.get("type") == "chart":
                                series_path = (*path, "layout", "series")
                                series = open_frames.get(series_path)
                                if series and isinstance(series.value, list):
                                    available = list(series.value)
                                    current_path = (*series_path, len(available))
                                    entry = open_frames.get(current_path)
                                    if entry and isinstance(entry.value, dict):
                                        partial = dict(entry.value)
                                        open_values = open_frames.get((*current_path, "values"))
                                        open_points = open_frames.get((*current_path, "points"))
                                        if open_points and isinstance(open_points.value, list):
                                            partial["points"] = list(open_points.value)
                                        if open_values and isinstance(open_values.value, list):
                                            partial["values"] = list(open_values.value)
                                            categories = root.get("categories")
                                            if not available and isinstance(categories, list):
                                                count = min(len(categories), len(partial["values"]))
                                                root["categories"] = categories[:count]
                                                partial["values"] = partial["values"][:count]
                                        if "values" in partial or "points" in partial:
                                            available.append(partial)
                                    root["series"] = available
                            current["layout"] = root
                    candidates.append(current)
            self.cards = accepted(candidates)
        return body if isinstance(body, str) else "", self.cards


class ReplyPreview:
    """逐块输入模型文字；只在需要向客户端发帧时读取 snapshot。"""

    def __init__(self, question=""):
        self.literal = bool(LITERAL_REQUEST.search(question))
        self.prose = StringIO()
        self.sections = []
        self.parts = []
        self.skip_closer = False
        self.line = ""
        self.fence = ""
        self.opener = ""
        self.wire = None
        self.wire_text = StringIO()

    def _prose_char(self, ch):
        if self.line is None:
            self.prose.write(ch)
            if ch == "\n":
                self.line = ""
            return
        self.line += ch
        marker = self.line.lstrip(" ")
        if not marker and len(self.line) <= 3:
            return
        possible_fence = marker.startswith(("`", "~")) and (
            marker == marker[0] * len(marker) or marker.startswith(marker[0] * 3)
        )
        if possible_fence and len(self.line) < 256:
            if ch != "\n":
                return
            match = re.fullmatch(r" {0,3}(`{3,}|~{3,})([^\n]*)\n", self.line)
            if match:
                fence, lang = match[1], match[2].strip().lower()
                if self.fence:
                    if fence.startswith(self.fence) and not lang:
                        self.fence = ""
                        if self.skip_closer:
                            self.skip_closer = False
                            self.line = ""
                            return
                else:
                    self.fence = fence
                    if lang in ("", "json"):
                        self.opener, self.line = self.line, ""
                        return
        if (
            marker in ("{", "[")
            and len(self.line) <= 4
            and (not self.fence or self.opener)
        ):
            self.wire = _Envelope(marker)
            self.wire_text.write(self.opener + self.line)
            self.line = ""
            return
        if self.opener and not marker.strip():
            self.opener += self.line
        else:
            self.prose.write(self.opener + self.line)
            self.opener = ""
        self.line = "" if ch == "\n" else None

    def feed(self, delta):
        delta = readable_unicode(delta)
        if self.literal:
            self.prose.write(delta)
            return
        for ch in delta:
            if self.wire is None:
                self._prose_char(ch)
            elif not self.wire.invalid:
                self.wire_text.write(ch)
                try:
                    self.wire.consume(ch)
                except (ValueError, OverflowError):
                    self.wire.invalid = True
                root = self.wire.root
                if self.wire.invalid:
                    # “{变量}”或 Markdown 链接也可能位于行首，继续逐字显示普通正文。
                    if isinstance(root, dict) and (
                        root.keys() & REPLY_FIELDS
                        or self.wire.stack[0].key in REPLY_FIELDS
                    ):
                        continue
                    self.prose.write(self.wire_text.getvalue())
                elif self.wire.stack:
                    continue
                elif is_reply_envelope(root):
                    body, cards = self.wire.snapshot()
                    self.sections.extend(
                        (
                            self.prose.getvalue().strip(),
                            body.strip(),
                            reply_page_declaration(root.get("answer_page")),
                        )
                    )
                    self.parts = merged(self.parts, place(cards, self.sections))
                    self.sections.append(self.wire.text_field("tail").strip())
                    self.prose = StringIO()
                    self.skip_closer = bool(self.fence)
                else:
                    self.prose.write(self.wire_text.getvalue())
                self.wire = None
                self.wire_text = StringIO()
                self.opener, self.line = "", "" if ch == "\n" else None

    def snapshot(self):
        prefix = self.prose.getvalue()
        if (
            self.wire is None
            and self.fence
            and not self.opener
            and not self.skip_closer
        ):
            prefix += self.line or ""
        if self.wire and isinstance(self.wire.root, list):
            prefix += self.wire_text.getvalue()
        has_object = self.wire and isinstance(self.wire.root, dict)
        if not self.sections and not has_object:
            return prefix, []
        sections = [*self.sections, prefix.strip()]
        cards = self.parts
        if has_object:
            body, current = self.wire.snapshot()
            body = body.strip()
            if self.wire.reading_field == "body" and sections[-1].startswith(body):
                body = ""
            sections.extend((body, reply_page_declaration(self.wire.root.get("answer_page"))))
            cards = merged(cards, place(current, sections))
            sections.append(self.wire.text_field("tail").strip())
        return joined_sections(sections), cards
