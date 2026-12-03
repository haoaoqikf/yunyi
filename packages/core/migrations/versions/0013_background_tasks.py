"""持久化通用后台任务，保留历史消息并结束旧候选。"""

from alembic import op

revision = "0013"
down_revision = "0012"


def upgrade():
    op.execute("""CREATE TABLE background_task (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, script TEXT NOT NULL, digest TEXT NOT NULL,
        schedule TEXT NOT NULL, timeout INTEGER NOT NULL, delivery TEXT NOT NULL,
        source INTEGER REFERENCES message(id), due TEXT, state TEXT NOT NULL,
        revision INTEGER NOT NULL)""")
    op.execute("CREATE INDEX background_due ON background_task(state,due)")
    op.execute("""CREATE TABLE background_run (
        id TEXT PRIMARY KEY, task TEXT NOT NULL REFERENCES background_task(id),
        state TEXT NOT NULL, scheduled TEXT NOT NULL,
        started TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished TEXT, result TEXT)""")
    op.execute("CREATE INDEX background_run_task ON background_run(task)")
    op.execute("""CREATE TABLE background_delivery (
        task TEXT NOT NULL REFERENCES background_task(id), key TEXT NOT NULL,
        message INTEGER REFERENCES message(id), PRIMARY KEY(task,key))""")
    op.execute("UPDATE memory_candidate SET state='rejected' WHERE state='pending'")
    op.execute("""UPDATE surface SET state='已取消',outcome='后台整理未采纳此候选',
                  revision=revision+1,decided=CURRENT_TIMESTAMP
                  WHERE kind='memory_candidate' AND state='待确认'""")
    op.execute("""UPDATE message SET detail=json_set(
                  COALESCE(detail,'{}'),'$.source',
                  (SELECT e.source FROM reminder r JOIN pr_event e ON e.id=r.event
                   WHERE r.message=message.id LIMIT 1))
                  WHERE EXISTS (SELECT 1 FROM reminder WHERE reminder.message=message.id)""")
    op.execute("DROP TABLE reminder")
    op.execute("DROP TABLE pr_event")
    op.execute("DROP TABLE coverage")
    op.execute("DELETE FROM settings WHERE name IN ('repo','covered_through')")


def downgrade():
    raise NotImplementedError("历史 PR 采集数据无法恢复")
