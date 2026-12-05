"""界定仓库外发布采集器允许交给核心的数据。"""

import re
from datetime import datetime, timezone

from .observation import TIMESTAMP

TAG = re.compile(r"[A-Za-z0-9@][A-Za-z0-9@._+/-]{0,119}")


def release_rows(result):
    if (set(result) != {"kind", "version", "items"} or type(result["version"]) is not int
            or result["version"] != 1 or not isinstance(result["items"], list) or len(result["items"]) > 12):
        raise ValueError("invalid release list")
    items = []
    for item in result["items"]:
        if not isinstance(item, dict) or set(item) != {"tag", "title", "body", "published"}:
            raise ValueError("invalid release row")
        if not all(isinstance(item[name], str) and len(item[name]) <= limit for name, limit in
                   (("tag", 120), ("title", 140), ("body", 3500), ("published", 40))):
            raise ValueError("invalid release field")
        if not TAG.fullmatch(item["tag"]) or any(segment in ("", ".", "..") for segment in item["tag"].split("/")):
            # 个别仓库允许非常规标签；跳过该条，继续采集其他正式版。
            continue
        if not TIMESTAMP.fullmatch(item["published"]):
            raise ValueError("release date needs a timezone")
        try:
            stamp = datetime.fromisoformat(item["published"]).astimezone(timezone.utc)
        except (ValueError, OverflowError) as exc:
            raise ValueError("invalid release date") from exc
        items.append({**item, "published": stamp.isoformat()})
    return {"kind": "project-releases", "version": 1, "items": items}
