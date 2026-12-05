"""Pin the preview kind to the resource revision that supplied the bytes."""

from pathlib import PurePath

from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None

_IMAGE = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif"}
_VIDEO = {".mp4", ".webm", ".mov", ".m4v"}
_CODE = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".json", ".css", ".rs", ".sh",
    ".ps1", ".c", ".h", ".cpp", ".hpp", ".java", ".go", ".sql", ".yml", ".yaml",
    ".toml", ".xml",
}


def _recover_kind(name, media_type):
    """Infer an older kind from its own metadata; old explicit overrides were not stored."""
    suffix = PurePath(name).suffix.lower()
    if suffix in _IMAGE:
        return "image"
    if suffix in _VIDEO:
        return "video"
    if suffix == ".pdf":
        return "pdf"
    if suffix in {".html", ".htm"}:
        return "web"
    if suffix in _CODE:
        return "code"
    if media_type.startswith("image/"):
        return "image"
    if media_type.startswith("video/"):
        return "video"
    if media_type == "application/pdf":
        return "pdf"
    if media_type in {"text/html", "application/xhtml+xml"}:
        return "web"
    return "document"


def upgrade():
    connection = op.get_bind()
    op.execute("ALTER TABLE resource_version ADD COLUMN kind TEXT NOT NULL DEFAULT 'document'")
    rows = connection.exec_driver_sql("""
        SELECT v.id, v.version, v.name, v.media_type, r.kind,
               MAX(v.version) OVER (PARTITION BY v.id) AS latest
        FROM resource_version v JOIN resource r ON r.id=v.id
    """).mappings()
    for batch in rows.partitions(500):
        connection.exec_driver_sql(
            "UPDATE resource_version SET kind=? WHERE id=? AND version=?",
            [
                (
                    row["kind"] if row["version"] == row["latest"]
                    else _recover_kind(row["name"], row["media_type"]),
                    row["id"],
                    row["version"],
                )
                for row in batch
            ],
        )


def downgrade():
    op.execute("ALTER TABLE resource_version DROP COLUMN kind")
