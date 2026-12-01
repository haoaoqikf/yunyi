"""将事项提醒与其他偏好分开，保留已有记忆。"""

from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.execute("CREATE INDEX reminder_message ON reminder(message)")
    op.execute("""CREATE TABLE retired_rule (memory INTEGER NOT NULL REFERENCES memory(id),
               item TEXT REFERENCES item(id), rule TEXT NOT NULL, PRIMARY KEY(memory,rule))""")
    op.execute("ALTER TABLE memory ADD COLUMN kind TEXT NOT NULL DEFAULT 'preference'")
    op.execute(
        "UPDATE memory SET kind='reminder' WHERE item IS NOT NULL AND instr(rule,'提醒')>0"
    )


def downgrade():
    op.drop_index("reminder_message", table_name="reminder")
    op.drop_table("retired_rule")
    op.drop_column("memory", "kind")
