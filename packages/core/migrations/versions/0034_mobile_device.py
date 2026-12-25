"""Per-device mobile credentials; existing local roles remain unchanged."""
from alembic import op
revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE mobile_device(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, identity TEXT NOT NULL,
        token_digest TEXT NOT NULL UNIQUE, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        revoked TEXT)""")


def downgrade():
    op.execute("DROP TABLE mobile_device")
