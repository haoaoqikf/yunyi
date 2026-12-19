"""Remember registration of each parallel submission child."""

from alembic import op
import sqlalchemy as sa

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "submission_receipt",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column("question", sa.Integer(), sa.ForeignKey("message.id", ondelete="CASCADE"), nullable=False),
        sa.Column("fingerprint", sa.Text(), nullable=False),
    )


def downgrade():
    op.drop_table("submission_receipt")
