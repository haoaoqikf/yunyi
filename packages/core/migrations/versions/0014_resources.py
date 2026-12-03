"""保存对话资源、内容版本与消息引用。"""

from alembic import op

revision = "0014"
down_revision = "0013"


def upgrade():
    # 资源身份与内容版本分开：同一来源更新内容时保留原标识并递增版本。
    op.execute("""CREATE TABLE resource (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        source TEXT NOT NULL,
        source_key TEXT UNIQUE,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    op.execute("""CREATE TABLE resource_version (
        id TEXT NOT NULL REFERENCES resource(id) ON DELETE CASCADE,
        version INTEGER NOT NULL CHECK(version > 0),
        name TEXT NOT NULL,
        media_type TEXT NOT NULL,
        size INTEGER NOT NULL CHECK(size >= 0 AND size <= 104857600),
        digest TEXT NOT NULL,
        path TEXT NOT NULL,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id, version))""")
    op.execute("""CREATE TABLE message_resource (
        message INTEGER NOT NULL REFERENCES message(id) ON DELETE CASCADE,
        resource TEXT NOT NULL,
        version INTEGER NOT NULL,
        position INTEGER NOT NULL CHECK(position >= 0),
        PRIMARY KEY(message, position),
        FOREIGN KEY(resource, version) REFERENCES resource_version(id, version))""")
    op.execute(
        "CREATE INDEX message_resource_lookup ON message_resource(resource, version)"
    )
    # 助手在回答生成期间登记的资源先挂在执行上，回答落库后再复制到消息引用。
    op.execute("""CREATE TABLE run_resource (
        run INTEGER NOT NULL REFERENCES agent_run(id) ON DELETE CASCADE,
        resource TEXT NOT NULL,
        version INTEGER NOT NULL,
        position INTEGER NOT NULL CHECK(position >= 0),
        PRIMARY KEY(run, position),
        FOREIGN KEY(resource, version) REFERENCES resource_version(id, version))""")
    op.execute("CREATE INDEX run_resource_lookup ON run_resource(resource, version)")


def downgrade():
    op.execute("DROP TABLE run_resource")
    op.execute("DROP TABLE message_resource")
    op.execute("DROP TABLE resource_version")
    op.execute("DROP TABLE resource")
