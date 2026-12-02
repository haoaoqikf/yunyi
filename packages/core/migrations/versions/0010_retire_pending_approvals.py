"""结束升级前尚未决定的逐次授权任务。"""

from alembic import op

revision = "0010"
down_revision = "0009"


def upgrade():
    op.execute("""
        UPDATE message SET status='已取消'
        WHERE status='等待授权' AND id IN (
            SELECT question FROM agent_run WHERE state='等待授权'
        )
    """)
    op.execute("""
        UPDATE surface SET state='已取消', outcome='旧版待授权任务已结束。',
                           revision=revision+1, decided=CURRENT_TIMESTAMP
        WHERE state='待确认' AND kind IN ('approval','run') AND (
            run IN (SELECT id FROM agent_run WHERE state='等待授权')
            OR id IN (SELECT 'run:' || id FROM agent_run WHERE state='等待授权')
        )
    """)
    op.execute("""
        UPDATE approval SET state='已取消', decided=CURRENT_TIMESTAMP
        WHERE state='待确认' AND run IN (
            SELECT id FROM agent_run WHERE state='等待授权'
        )
    """)
    op.execute("UPDATE agent_run SET state='已取消' WHERE state='等待授权'")


def downgrade():
    pass
