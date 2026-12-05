"""单会话数据工作台与已校验的来源缓存。"""

from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE data_workbench (
            id INTEGER PRIMARY KEY REFERENCES message(id),
            version INTEGER NOT NULL DEFAULT 1,
            selection TEXT NOT NULL,
            series TEXT NOT NULL DEFAULT '{}',
            failures TEXT NOT NULL DEFAULT '[]',
            phase TEXT NOT NULL DEFAULT 'loading'
                CHECK (phase IN ('loading','complete','partial','failed','stopped'))
        )
    """)
    op.execute("""
        CREATE TABLE data_workbench_cache (
            metric TEXT NOT NULL, country TEXT NOT NULL, year INTEGER NOT NULL,
            points TEXT NOT NULL, fetched TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (metric, country, year)
        )
    """)


def downgrade():
    op.execute("DROP TABLE data_workbench_cache")
    op.execute("DROP TABLE data_workbench")
