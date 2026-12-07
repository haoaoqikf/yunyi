"""保留每条创建请求的提交结果与首采记录，重试无需重复登记。"""

from alembic import op

revision = "0025"
down_revision = "0024"


def upgrade():
    op.execute("""CREATE TABLE background_setup (
        source INTEGER PRIMARY KEY REFERENCES message(id),
        task TEXT NOT NULL REFERENCES background_task(id),
        revision INTEGER NOT NULL,
        first_run TEXT UNIQUE,
        start_error TEXT
    )""")
    op.execute("CREATE INDEX background_setup_task ON background_setup(task,revision)")
    op.execute("ALTER TABLE background_run ADD COLUMN diagnostic TEXT")


def downgrade():
    raise NotImplementedError("不能丢弃后台创建及首采记录")
