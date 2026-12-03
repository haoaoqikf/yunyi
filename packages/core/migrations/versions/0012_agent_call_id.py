"""关联执行日志中的调用和结果。"""

from alembic import op

revision = "0012"
down_revision = "0011"


def upgrade():
    op.execute("ALTER TABLE agent_step ADD COLUMN call_id TEXT")
    op.execute("CREATE INDEX agent_step_run_seq ON agent_step(run, seq)")


def downgrade():
    op.drop_index("agent_step_run_seq", table_name="agent_step")
    op.execute("ALTER TABLE agent_step DROP COLUMN call_id")
