"""Settle historical file-delivery cards while keeping their reveal action."""

from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        """UPDATE surface
           SET state='已完成', decided=COALESCE(decided,CURRENT_TIMESTAMP), revision=revision+1
           WHERE kind='file' AND origin='file-delivery' AND state='待确认'"""
    )


def downgrade():
    op.execute(
        """UPDATE surface
           SET state='待确认', decided=NULL, revision=revision+1
           WHERE kind='file' AND origin='file-delivery' AND state='已完成'"""
    )
