"""在资源版本保留对话内展示方式。"""

from alembic import op

revision = "0017"
down_revision = "0016"


def upgrade():
    op.execute("ALTER TABLE resource_version ADD COLUMN inline_visual INTEGER NOT NULL DEFAULT 0 CHECK(inline_visual IN (0,1))")


def downgrade():
    op.execute("ALTER TABLE resource_version DROP COLUMN inline_visual")
