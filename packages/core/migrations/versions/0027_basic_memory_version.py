"""Track every memory mutation, including disabled and archived records."""
from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade():
    for event in ("INSERT", "UPDATE", "DELETE"):
        op.execute(f"""CREATE TRIGGER basic_memory_generation_{event.lower()} AFTER {event} ON memory
            BEGIN
              INSERT INTO settings(name,value) VALUES ('basic_memory_version','1')
              ON CONFLICT(name) DO UPDATE SET value=CAST(settings.value AS INTEGER)+1;
            END""")


def downgrade():
    for event in ("insert", "update", "delete"):
        op.execute(f"DROP TRIGGER basic_memory_generation_{event}")
    op.execute("DELETE FROM settings WHERE name='basic_memory_version'")
