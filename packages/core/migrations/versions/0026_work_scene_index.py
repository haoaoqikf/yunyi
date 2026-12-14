"""Index existing question records by their explicit work scene."""

from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE INDEX work_scene_turns ON message(json_extract(detail, '$.work_scene'), id DESC)
                  WHERE role='用户' AND json_valid(detail)""")
    op.execute("CREATE INDEX work_scene_run_question ON agent_run(question,id DESC)")


def downgrade():
    op.execute("DROP INDEX work_scene_run_question")
    op.execute("DROP INDEX work_scene_turns")
