"""Persist explicit project and batch identifiers from discovery feeds."""

from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE discovery_signal ADD COLUMN project_id TEXT")
    op.execute("ALTER TABLE discovery_signal ADD COLUMN batch_id TEXT")


def downgrade():
    op.execute("ALTER TABLE discovery_signal DROP COLUMN batch_id")
    op.execute("ALTER TABLE discovery_signal DROP COLUMN project_id")
