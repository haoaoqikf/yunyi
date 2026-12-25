"""Versioned task result contracts, diagnostics and bounded repair receipts."""
from alembic import op
revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE background_task ADD COLUMN result_contract TEXT NOT NULL DEFAULT 'legacy'")
    op.execute("ALTER TABLE background_task ADD COLUMN output_adapter TEXT")
    op.execute("ALTER TABLE background_run ADD COLUMN stage TEXT")
    op.execute("ALTER TABLE background_run ADD COLUMN error_code TEXT")
    op.execute("ALTER TABLE background_run ADD COLUMN delivery_state TEXT")
    op.execute("""CREATE TABLE background_repair (
        id TEXT PRIMARY KEY, task TEXT NOT NULL REFERENCES background_task(id),
        run TEXT NOT NULL REFERENCES background_run(id), revision INTEGER NOT NULL,
        digest TEXT NOT NULL, trust_revision INTEGER NOT NULL, error_code TEXT NOT NULL,
        eligible INTEGER NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        adapter TEXT, applied_revision INTEGER, diagnostic TEXT, retry_after TEXT,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished TEXT,
        UNIQUE(task,digest,error_code))""")
    op.execute("CREATE INDEX background_repair_pending ON background_repair(state,created)")


def downgrade():
    raise NotImplementedError("任务契约修复记录不能安全降级")
