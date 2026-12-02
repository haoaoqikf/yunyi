"""将事项提醒与其他偏好分开，保留已有记忆。"""

from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.execute("CREATE INDEX reminder_message ON reminder(message)")
    op.execute("""CREATE TABLE retired_rule (memory INTEGER NOT NULL REFERENCES memory(id),
               item TEXT REFERENCES item(id), rule TEXT NOT NULL, PRIMARY KEY(memory,rule))""")
    op.execute("ALTER TABLE memory ADD COLUMN kind TEXT NOT NULL DEFAULT 'preference'")
    op.execute("ALTER TABLE memory ADD COLUMN origin TEXT NOT NULL DEFAULT 'explicit'")
    op.execute("ALTER TABLE memory ADD COLUMN sensitivity TEXT NOT NULL DEFAULT 'unspecified'")
    op.execute("""CREATE TABLE memory_candidate (
        id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE,
        source INTEGER NOT NULL REFERENCES message(id),
        item TEXT REFERENCES item(id), kind TEXT NOT NULL, rule TEXT NOT NULL,
        evidence TEXT NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL,
        memory INTEGER REFERENCES memory(id))""")
    op.execute("""CREATE TABLE memory_revision (
        memory INTEGER NOT NULL REFERENCES memory(id),
        source INTEGER NOT NULL REFERENCES message(id),
        rule TEXT NOT NULL, kind TEXT NOT NULL, enabled INTEGER NOT NULL,
        origin TEXT NOT NULL, sensitivity TEXT NOT NULL, updated TEXT NOT NULL,
        PRIMARY KEY(memory,source))""")
    op.execute("""CREATE TRIGGER memory_before_revision BEFORE UPDATE ON memory
        WHEN OLD.source != NEW.source
        BEGIN
          INSERT INTO memory_revision VALUES
            (OLD.id, OLD.source, OLD.rule, OLD.kind, OLD.enabled,
             OLD.origin, OLD.sensitivity, OLD.updated);
        END""")
    op.execute(
        "UPDATE memory SET kind='reminder' WHERE item IS NOT NULL AND instr(rule,'提醒')>0"
    )


def downgrade():
    op.drop_table("memory_candidate")
    op.execute("DROP TRIGGER memory_before_revision")
    op.drop_table("memory_revision")
    op.drop_column("memory", "sensitivity")
    op.drop_column("memory", "origin")
    op.drop_index("reminder_message", table_name="reminder")
    op.drop_table("retired_rule")
    op.drop_column("memory", "kind")
