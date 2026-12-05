"""保存发现缓存、略过反馈和实际使用记录，不改已有后台任务。"""

from alembic import op

revision = "0019"
down_revision = "0018"


def upgrade():
    op.execute("""CREATE TABLE discovery_signal (
        url TEXT PRIMARY KEY, feed TEXT NOT NULL, title TEXT NOT NULL,
        summary TEXT NOT NULL, published TEXT NOT NULL
    )""")
    op.execute("CREATE INDEX discovery_signal_recency ON discovery_signal(published)")
    op.execute("""CREATE TABLE discovery_dismissal (
        id TEXT PRIMARY KEY, until TEXT NOT NULL
    )""")
    op.execute("""CREATE TABLE capability_use (
        id TEXT PRIMARY KEY, used TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")


def downgrade():
    op.execute("DROP TABLE capability_use")
    op.execute("DROP TABLE discovery_dismissal")
    op.execute("DROP TABLE discovery_signal")
