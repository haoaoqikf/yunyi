"""持久化当前任务的决策。"""

from alembic import op

revision = "0011"
down_revision = "0010"


def upgrade():
    op.execute("ALTER TABLE approval ADD COLUMN decision TEXT")


def downgrade():
    op.execute("ALTER TABLE approval DROP COLUMN decision")
