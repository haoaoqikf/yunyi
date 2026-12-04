"""持久化仓库外观察脚本的事件与去重状态。"""

from alembic import op

revision = "0016"
down_revision = "0015"


def upgrade():
    op.execute("""CREATE TABLE observation_event (
        task TEXT NOT NULL REFERENCES background_task(id),
        source TEXT NOT NULL, id TEXT NOT NULL, subject TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('alert','recovered')), time TEXT NOT NULL,
        facts TEXT NOT NULL, run TEXT NOT NULL REFERENCES background_run(id),
        disposition TEXT NOT NULL CHECK(disposition IN ('opened','ongoing','recovered','unchanged','stale')),
        message INTEGER REFERENCES message(id), PRIMARY KEY(task,source,id))""")
    op.execute("CREATE INDEX observation_subject ON observation_event(task,source,subject,time)")


def downgrade():
    op.execute("DROP TABLE observation_event")
