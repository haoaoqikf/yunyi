"""把回答组件登记表同步进共享协议；只重写 definitions 里的两段。

组件的类型、字段与上限只在 `yunyi_core.components` 登记一次。协议文件仍是
运行时的权威（桌面构建时用 Ajv 编译它），因此需要一份可提交的镜像：这个脚本
就是镜像的生成器，测试会比对两段是否与登记表一致。

从仓库根目录运行：

    .venv/Scripts/python scripts/sync-protocol-schema.py
"""

import json
import re
from pathlib import Path

from yunyi_core.components import (
    component_definition,
    components_definition,
    panel_node_definition,
)

path = Path(__file__).resolve().parents[1] / "packages/protocol/schemas/v1.json"


def _end(text, start):
    """从 `{` 或 `[` 找到配对的结束位置；字符串里的括号不计入层级。"""
    depth = 0
    in_string = escape = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char in "{[":
            depth += 1
        elif char in "}]":
            depth -= 1
            if depth == 0:
                return index + 1
    raise ValueError("协议文件的组件定义没有闭合")


def _replace(text, name, value):
    match = re.search(rf'^    "{name}": ', text, re.M)
    if match is None:
        raise ValueError(f"协议文件缺少 definitions.{name}")
    start = match.end()
    stop = _end(text, start)
    body = json.dumps(value, ensure_ascii=False, indent=2).replace("\n", "\n    ")
    return text[:start] + body + text[stop:]


text = path.read_text(encoding="utf-8")
updated = _replace(text, "panelNode", panel_node_definition())
updated = _replace(updated, "component", component_definition())
updated = _replace(updated, "components", components_definition())
if updated == text:
    print("协议已与登记表一致。")
else:
    path.write_text(updated, encoding="utf-8", newline="\n")
    print(f"已更新 {path.relative_to(path.parents[3])}")
