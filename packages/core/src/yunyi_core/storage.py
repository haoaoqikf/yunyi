import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.engine import URL

from .errors import UserError
from .submission_receipts import record_message


class Store:
    def __init__(self, directory: Path):
        directory.mkdir(parents=True, exist_ok=True)
        self.path = directory / "yunyi.sqlite3"
        migrations = Path(__file__).parent / "migrations"
        if not migrations.exists():
            migrations = Path(__file__).parents[2] / "migrations"
        config = Config()
        config.set_main_option("script_location", str(migrations).replace("%", "%%"))
        engine = create_engine(URL.create("sqlite", database=str(self.path)))
        try:
            with engine.begin() as connection:
                exists = connection.exec_driver_sql(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='provider'"
                ).scalar()
                if exists and connection.exec_driver_sql(
                    """SELECT count(*) FROM sqlite_master WHERE type='table'
                       AND name IN ('conversation_checkpoint','memory_revision','memory_candidate')"""
                ).scalar() != 3:
                    raise UserError("此开发数据目录使用旧结构，请保留原目录并指定新的数据目录。")
                config.attributes["connection"] = connection
                command.upgrade(config, "head")
        finally:
            engine.dispose()

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()


def setting(db, name, default=None):
    row = db.execute("SELECT value FROM settings WHERE name=?", (name,)).fetchone()
    return json.loads(row[0]) if row else default


def save_setting(db, name, value):
    db.execute(
        "INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
        (name, json.dumps(value, ensure_ascii=False)),
    )


def message(db, role, body, item=None, status="完成", reply_to=None, detail=None):
    id = db.execute(
        "INSERT INTO message(role,body,item,status,reply_to,detail) VALUES (?,?,?,?,?,?)",
        (
            role,
            body,
            item,
            status,
            reply_to,
            json.dumps(detail, ensure_ascii=False) if detail else None,
        ),
    ).lastrowid
    record_message(db, role, id)
    return id
