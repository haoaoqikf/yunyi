"""实例声明承载空间：凭据输入与不可逆操作独占注意力。"""

from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade():
    op.execute(
        "ALTER TABLE surface ADD COLUMN container TEXT NOT NULL DEFAULT 'inline'"
    )


def downgrade():
    op.execute("ALTER TABLE surface DROP COLUMN container")
