"""Distinguish an interrupted data analysis from an explicit stop."""

from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE data_workbench ADD COLUMN interrupted INTEGER NOT NULL DEFAULT 0")


def downgrade():
    op.execute("ALTER TABLE data_workbench DROP COLUMN interrupted")
