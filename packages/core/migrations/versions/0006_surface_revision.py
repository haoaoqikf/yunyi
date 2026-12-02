"""交互实例带版本，用于并发前置校验与后续增量更新。"""

from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade():
    op.execute("ALTER TABLE surface ADD COLUMN revision INTEGER NOT NULL DEFAULT 0")


def downgrade():
    op.execute("ALTER TABLE surface DROP COLUMN revision")
