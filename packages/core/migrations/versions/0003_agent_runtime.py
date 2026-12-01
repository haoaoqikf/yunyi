"""保存本地执行运行、步骤与待确认操作。"""

from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade():
    op.execute(
        """CREATE TABLE agent_run (
            id INTEGER PRIMARY KEY,
            question INTEGER NOT NULL REFERENCES message(id),
            item TEXT REFERENCES item(id),
            state TEXT NOT NULL,
            workdir TEXT,
            conversation TEXT,
            usage TEXT,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"""
    )
    op.execute(
        """CREATE TABLE agent_step (
            id INTEGER PRIMARY KEY,
            run INTEGER NOT NULL REFERENCES agent_run(id),
            seq INTEGER NOT NULL,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            state TEXT NOT NULL,
            detail TEXT,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"""
    )
    op.execute(
        """CREATE TABLE approval (
            id TEXT PRIMARY KEY,
            run INTEGER NOT NULL REFERENCES agent_run(id),
            tool_call_id TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            args TEXT,
            target TEXT,
            state TEXT NOT NULL,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            decided TEXT)"""
    )
    op.execute("CREATE INDEX approval_pending ON approval(run, state)")


def downgrade():
    op.drop_index("approval_pending", table_name="approval")
    op.drop_table("approval")
    op.drop_table("agent_step")
    op.drop_table("agent_run")
