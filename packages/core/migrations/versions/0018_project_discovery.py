"""保存项目关注和已观察到的发布。"""

from alembic import op

revision = "0018"
down_revision = "0017"


def upgrade():
    op.execute("""CREATE TABLE project_watch (
        task TEXT PRIMARY KEY REFERENCES background_task(id),
        project TEXT NOT NULL, repo TEXT NOT NULL, terms TEXT NOT NULL,
        installed TEXT NOT NULL, urgent INTEGER NOT NULL, baseline INTEGER NOT NULL DEFAULT 0,
        UNIQUE(project, repo))""")
    op.execute("""CREATE TABLE project_release (
        task TEXT NOT NULL REFERENCES project_watch(task),
        tag TEXT NOT NULL, title TEXT NOT NULL, evidence TEXT NOT NULL,
        url TEXT NOT NULL, priority TEXT NOT NULL, published TEXT NOT NULL,
        dismissed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(task, tag))""")


def downgrade():
    op.execute("DROP TABLE project_release")
    op.execute("DROP TABLE project_watch")
