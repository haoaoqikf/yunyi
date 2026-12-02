"""实例可绑定本地业务状态，状态变化时由核心重建展示数据。"""

from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade():
    op.execute("ALTER TABLE surface ADD COLUMN source TEXT")


def downgrade():
    op.execute("ALTER TABLE surface DROP COLUMN source")
