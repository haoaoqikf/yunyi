"""把已完成的课堂问答追加到现有日常时间线。"""

import argparse
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import sqlite3

from yunyi_core.protocol import envelope, validator
from yunyi_core.storage import setting


def restore_history(source_path, target_path):
    """按源库标识和原消息编号去重；一个事务内重建答复和依据的关联。"""
    source_path, target_path = Path(source_path).resolve(), Path(target_path).resolve()
    if source_path == target_path:
        raise ValueError("课堂和日常数据不能指向同一文件。")
    with (
        closing(sqlite3.connect(source_path.as_uri() + "?mode=ro", uri=True)) as src,
        closing(sqlite3.connect(target_path.as_uri() + "?mode=rw", uri=True, timeout=15)) as dst,
        dst,
    ):
        src.row_factory = sqlite3.Row
        src.execute("BEGIN")
        source_id = setting(src, "vault")
        dst.execute("PRAGMA foreign_keys=ON")
        dst.execute("BEGIN IMMEDIATE")
        if not source_id or source_id == setting(dst, "vault"):
            raise ValueError("请选择来自独立课堂的数据。")
        origin = sha256(source_id.encode()).hexdigest()
        links = dict(dst.execute(
            """SELECT json_extract(detail,'$.classroom.message'),id FROM message
               WHERE json_extract(detail,'$.classroom.origin')=?""", (origin,)
        ))
        initial = len(links)
        for row in src.execute("SELECT * FROM message ORDER BY id"):
            if row["id"] in links:
                continue
            if row["role"] not in ("用户", "云仪") or row["status"] != "完成" or row["item"]:
                raise ValueError("原课堂含未完成或关联外部事项的消息。")
            detail = json.loads(row["detail"] or "{}")
            if detail.keys() - {"sources", "memory_sources", "memory", "components", "component", "chart"}:
                raise ValueError("原课堂包含无法还原的消息类型。")
            # 课堂里扮演学生时设置的偏好只作为历史依据，生效偏好属于日常用户。
            refs = list(dict.fromkeys([*detail.get("sources", []), *detail.pop("memory_sources", [])]))
            try:
                detail["sources"] = [links[i] for i in refs]
                reply = links[row["reply_to"]] if row["reply_to"] is not None else None
            except KeyError as exc:
                raise ValueError(f"原消息 {row['id']} 缺少在先来源 {exc.args[0]}。") from exc
            detail["classroom"] = {"origin": origin, "message": row["id"]}
            record = {"id": row["id"], "body": row["body"], "detail": detail}
            if not validator.is_valid(envelope("response", id="restore", result={"messages": [record]})):
                raise ValueError(f"原消息 {row['id']} 的展示数据不符合协议。")
            links[row["id"]] = dst.execute(
                """INSERT INTO message(role,body,created,status,reply_to,detail)
                   VALUES (?,?,?,?,?,?)""",
                (row["role"], row["body"], row["created"], row["status"], reply,
                 json.dumps(detail, ensure_ascii=False)),
            ).lastrowid
        return len(links) - initial


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", type=Path, required=True)
    parser.add_argument("--target-db", type=Path, required=True)
    args = parser.parse_args()
    if not (args.run_dir / "design.json").is_file():
        parser.error("课堂目录缺少 design.json。")
    count = restore_history(args.run_dir / "classroom" / "yunyi.sqlite3", args.target_db)
    print(f"已追加 {count} 条课堂记录。")


if __name__ == "__main__":
    main()
