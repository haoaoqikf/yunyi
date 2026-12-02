"""云仪首版的持久化记录。"""

from alembic import op

revision = "0001"
down_revision = None


def upgrade():
    for statement in (
        """CREATE TABLE provider (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, api TEXT NOT NULL,
            base_url TEXT NOT NULL, models TEXT NOT NULL)""",
        "CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
        """CREATE TABLE item (
            id TEXT PRIMARY KEY, reason TEXT NOT NULL, state TEXT NOT NULL DEFAULT '等待采集',
            head TEXT, cursor TEXT)""",
        """CREATE TABLE message (
            id INTEGER PRIMARY KEY, role TEXT NOT NULL, body TEXT NOT NULL,
            status TEXT NOT NULL, item TEXT REFERENCES item(id), reply_to INTEGER UNIQUE REFERENCES message(id),
            created TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, detail TEXT)""",
        "CREATE INDEX message_item_history ON message(item, id)",
        """CREATE TABLE conversation_checkpoint (
            id INTEGER PRIMARY KEY, item TEXT REFERENCES item(id),
            first_message INTEGER NOT NULL REFERENCES message(id),
            last_message INTEGER NOT NULL REFERENCES message(id),
            parent INTEGER REFERENCES conversation_checkpoint(id),
            body TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
            input_tokens INTEGER, output_tokens INTEGER,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""",
        "CREATE INDEX checkpoint_scope ON conversation_checkpoint(item, last_message)",
        """CREATE TABLE memory (
            id INTEGER PRIMARY KEY, item TEXT REFERENCES item(id), rule TEXT NOT NULL,
            enabled INTEGER NOT NULL, source INTEGER NOT NULL REFERENCES message(id),
            updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""",
        """CREATE TABLE pr_event (
            id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES item(id), at TEXT NOT NULL,
            state TEXT NOT NULL, source TEXT NOT NULL, needs_action INTEGER NOT NULL)""",
        "CREATE INDEX event_date ON pr_event(needs_action, at)",
        """CREATE TABLE reminder (
            id INTEGER PRIMARY KEY, event TEXT UNIQUE NOT NULL REFERENCES pr_event(id),
            rule TEXT NOT NULL, feedback TEXT, message INTEGER NOT NULL REFERENCES message(id))""",
        "CREATE TABLE coverage (day TEXT PRIMARY KEY)",
        """CREATE TABLE delegation (
            id INTEGER PRIMARY KEY, goal TEXT NOT NULL, directory TEXT NOT NULL,
            state TEXT NOT NULL, session TEXT, item TEXT REFERENCES item(id))""",
    ):
        op.execute(statement)


def downgrade():
    for table in (
        "delegation",
        "coverage",
        "reminder",
        "pr_event",
        "memory",
        "conversation_checkpoint",
        "message",
        "item",
        "settings",
        "provider",
    ):
        op.drop_table(table)
