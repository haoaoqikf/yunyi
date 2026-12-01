"""依次完成开课、力学、电学、回访和曲线追问，导出只读审计所需证据。"""

import argparse
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from yunyi_core.service import Service

from .lessons import course, new_design
from .physics import siena_question
from .runner import Classroom, exclusive_run, selected_model


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", required=True, type=Path, help="新的独立目录；恢复时指定原目录")
    parser.add_argument("--siena-csv", required=True, type=Path, help="Siena 公开课的 shm_mass_spring_good.csv")
    parser.add_argument("--config-db", type=Path, help="只读供应商配置，默认使用桌面应用数据目录的 yunyi.sqlite3")
    parser.add_argument("--resume", action="store_true", help="跳过已完成题目，重试原消息 ID")
    args = parser.parse_args(argv)
    directory = args.run_dir.resolve()
    try:
        database = args.config_db
        if database is None:
            data_dir = os.environ.get("YUNYI_DATA_DIR") or Path(os.environ["LOCALAPPDATA"]) / "app.yunyi.desktop"
            database = Path(data_dir) / "yunyi.sqlite3"
        if directory.is_relative_to(database.resolve().parent):
            raise ValueError("运行目录须位于原应用数据目录之外。")
        sensor = siena_question(args.siena_csv)
        choice, answer = selected_model(database)
        manifest = directory / "design.json"
        if args.resume:
            if not manifest.is_file() or not (directory / "classroom" / "yunyi.sqlite3").is_file():
                raise ValueError("原课堂缺少 design.json 或消息数据库。")
        else:
            directory.mkdir(exist_ok=False, parents=True)
        with exclusive_run(directory):
            if args.resume:
                design = json.loads(manifest.read_text(encoding="utf-8"))
                if design.get("course_version") != 1 or design.get("provider_id") != choice["id"] or design["model"] != choice["model"]:
                    raise ValueError("原课堂版本或默认供应商、模型已改变。请恢复原选择，或使用新目录。")
            else:
                design = {**new_design(), "course_version": 1, "provider_id": choice["id"], "model": choice["model"]}
                temporary = manifest.with_suffix(".tmp")
                temporary.write_text(json.dumps(design, ensure_ascii=False, indent=2), encoding="utf-8")
                temporary.replace(manifest)
            with closing(Service(directory / "classroom", lambda *_: None, vault={})) as service:
                Classroom(service, directory, design, answer).run(course(design, sensor))
        print(f"课程完成。证据目录 {directory}")
        return 0
    except (KeyError, OSError, ValueError, RuntimeError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
