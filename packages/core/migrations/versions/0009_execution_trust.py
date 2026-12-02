"""全局执行授权与审计。"""

from alembic import op

revision = "0009"
down_revision = "0008"


def upgrade():
    op.execute("""
        CREATE TABLE execution_audit (
            id INTEGER PRIMARY KEY,
            action TEXT NOT NULL,
            operation TEXT,
            capability TEXT,
            detail TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)


def downgrade():
    op.execute("DROP TABLE execution_audit")
