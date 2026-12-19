"""Record the chosen ACP executor with its task."""

from alembic import op
import sqlalchemy as sa

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("delegation", sa.Column("executor", sa.Text(), nullable=False, server_default=""))
    op.execute("UPDATE delegation SET executor='claude'")


def downgrade():
    op.drop_column("delegation", "executor")
