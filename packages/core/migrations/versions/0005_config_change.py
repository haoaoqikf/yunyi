"""配置变更留痕，供撤销与审计使用。"""

from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade():
    op.execute(
        """CREATE TABLE config_change (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item TEXT NOT NULL,
            origin TEXT NOT NULL,
            old TEXT,
            new TEXT,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"""
    )
    op.execute("CREATE INDEX config_change_item ON config_change(item, id)")


def downgrade():
    op.execute("DROP INDEX config_change_item")
    op.execute("DROP TABLE config_change")
