"""Persistent and versioned read-only supply analysis."""

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE supply_analysis (
            id INTEGER PRIMARY KEY REFERENCES message(id),
            version INTEGER NOT NULL,
            objective TEXT NOT NULL,
            sources TEXT NOT NULL
        )
    """)
    op.execute("""
        CREATE TABLE supply_analysis_version (
            id INTEGER NOT NULL REFERENCES supply_analysis(id),
            version INTEGER NOT NULL,
            request INTEGER NOT NULL REFERENCES message(id),
            selection TEXT NOT NULL,
            payload TEXT NOT NULL,
            PRIMARY KEY (id, version)
        )
    """)


def downgrade():
    op.execute("DROP TABLE supply_analysis_version")
    op.execute("DROP TABLE supply_analysis")
