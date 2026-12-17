"""Keep the latest daily occurrence skipped without inventing a task run."""

from alembic import op
import sqlalchemy as sa

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("background_task", sa.Column("last_missed", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("background_task", "last_missed")
