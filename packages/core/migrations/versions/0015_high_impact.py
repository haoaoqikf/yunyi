"""记录必须按确切内容确认的外部操作。"""

from alembic import op

revision = "0015"
down_revision = "0014"


def upgrade():
    op.execute("""CREATE TABLE high_impact_action (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN
            ('prepared','executing','succeeded','cancelled','unverified')),
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")


def downgrade():
    op.execute("DROP TABLE high_impact_action")
