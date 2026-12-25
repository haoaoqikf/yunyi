"""Durable receipts for the local multi-role transport."""

from alembic import op
import sqlalchemy as sa

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("role_request",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column("fingerprint", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("response", sa.Text()),
        sa.Column("updated", sa.Text(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")))
    op.create_table("role_job",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column("operation", sa.Text(), nullable=False),
        sa.Column("node", sa.Text()),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("created", sa.Text(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated", sa.Text(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")))


def downgrade():
    op.drop_table("role_job")
    op.drop_table("role_request")
