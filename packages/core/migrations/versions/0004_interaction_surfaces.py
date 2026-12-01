"""把授权登记为挂在消息上的交互实例。"""

from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade():
    op.execute(
        """CREATE TABLE surface (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            origin TEXT NOT NULL,
            message INTEGER REFERENCES message(id),
            run INTEGER,
            ref TEXT,
            payload TEXT NOT NULL,
            state TEXT NOT NULL,
            outcome TEXT,
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            decided TEXT)"""
    )
    op.execute("CREATE INDEX surface_message ON surface(message, id)")
    # 本地工具授权：状态以 approval 行为准，实例只保存可展示的请求。
    op.execute(
        """INSERT OR IGNORE INTO surface(id,kind,origin,message,run,ref,payload,state,created,decided)
            SELECT 'approval:'||a.id,'approval','client',r.question,a.run,a.id,
                   json_object('tool_name',a.tool_name,'target',a.target,'args',a.args),
                   CASE a.state WHEN '待确认' THEN '待确认'
                                WHEN '允许' THEN '允许'
                                WHEN '拒绝' THEN '拒绝'
                                ELSE '已取消' END,
                   a.created,a.decided
            FROM approval a LEFT JOIN agent_run r ON r.id=a.run"""
    )
    # 委托授权：决定记录在同一条消息之后，未解决的一律视为已中断。
    op.execute(
        """INSERT OR IGNORE INTO surface(id,kind,origin,message,payload,state,outcome,created,decided)
            SELECT 'permission:'||json_extract(m.detail,'$.permission'),'approval','client',m.id,
                   json_object('tool_name',json_extract(m.detail,'$.tool_kind'),
                               'target',json_extract(m.detail,'$.target')),
                   COALESCE((SELECT CASE WHEN x.body LIKE '已允许%' THEN '允许' ELSE '拒绝' END
                             FROM message x
                             WHERE json_extract(x.detail,'$.resolved')=json_extract(m.detail,'$.permission')
                             LIMIT 1),'已中断'),
                   (SELECT x.body FROM message x
                    WHERE json_extract(x.detail,'$.resolved')=json_extract(m.detail,'$.permission')
                    LIMIT 1),
                   m.created,
                   (SELECT x.created FROM message x
                    WHERE json_extract(x.detail,'$.resolved')=json_extract(m.detail,'$.permission')
                    LIMIT 1)
            FROM message m
            WHERE json_extract(m.detail,'$.permission') IS NOT NULL"""
    )


def downgrade():
    op.drop_index("surface_message", table_name="surface")
    op.drop_table("surface")
