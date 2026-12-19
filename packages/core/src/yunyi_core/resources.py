"""受核心管理的对话资源：稳定标识、内容版本与消息引用。

资源内容保存在数据根下的 `resources/<标识>/<版本>.bin`。正文先写临时文件并完整
落盘，再登记版本；同一来源更新后保留资源标识并递增版本，旧回答仍指向旧版本。
"""

import hashlib
import mimetypes
import os
import re
import tempfile
from pathlib import Path
from threading import RLock
from uuid import uuid4

from .errors import UserError

MAX_RESOURCE_BYTES = 100 * 1024 * 1024
MAX_IMPORT_BYTES = 20 * 1024 * 1024
KINDS = {"image", "video", "document", "code", "pdf", "web"}
SOURCES = {"user", "assistant", "tool", "web"}

_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif"}
_VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov", ".m4v"}
_CODE_EXTENSIONS = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".json", ".html", ".css", ".rs", ".sh",
    ".ps1", ".c", ".h", ".cpp", ".hpp", ".java", ".go", ".sql", ".yml", ".yaml",
    ".toml", ".xml",
}
_MEDIA_TYPE = re.compile(r"^[-\w.+]+/[-\w.+]+$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_RESOURCE_ID = re.compile(r"^[0-9a-fA-F-]{36}$")
_RESOURCE_LINK = re.compile(
    r"(!?)\[([^\]\n]{0,200})\]\(\s*resource:([0-9a-fA-F-]{36})(?:/(\d{1,9}))?(?:#p([1-9][0-9]{0,3}))?\s*\)"
)


def infer_kind(name, media_type=None):
    suffix = Path(name).suffix.lower()
    if suffix in _IMAGE_EXTENSIONS:
        return "image"
    if suffix in _VIDEO_EXTENSIONS:
        return "video"
    if suffix == ".pdf":
        return "pdf"
    if suffix in (".html", ".htm"):
        return "web"
    if suffix in _CODE_EXTENSIONS:
        return "code"
    if media_type:
        if media_type.startswith("image/"):
            return "image"
        if media_type.startswith("video/"):
            return "video"
        if media_type == "application/pdf":
            return "pdf"
        if media_type in ("text/html", "application/xhtml+xml"):
            return "web"
        if media_type.startswith("text/"):
            return "document"
    return "document"


def _clean_name(name):
    if not isinstance(name, str):
        raise UserError("资源名称无效。")
    name = name.strip()
    if not name or len(name) > 240 or _CONTROL.search(name):
        raise UserError("资源名称无效。")
    if name in (".", "..") or "/" in name or "\\" in name or ":" in name:
        raise UserError("资源名称无效。")
    if Path(name).name != name:
        raise UserError("资源名称无效。")
    return name


def _clean_media_type(media_type, name):
    if media_type is None:
        return mimetypes.guess_type(name)[0] or "application/octet-stream"
    if not isinstance(media_type, str) or len(media_type) > 128 or not _MEDIA_TYPE.match(media_type):
        raise UserError("资源类型无效。")
    return media_type


class Resources:
    def __init__(self, store):
        self.store = store
        self.root = (store.path.parent / "resources").resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()
        self._verified_ranges = {}


    # ---- 登记 ----

    def register(
        self,
        data,
        name,
        kind=None,
        media_type=None,
        source="user",
        source_key=None,
        *, inline_visual=False,
    ):
        """登记一份内容；同一来源标识内容未变时复用已有版本。"""
        if not isinstance(data, (bytes, bytearray, memoryview)):
            raise UserError("资源内容无效。")
        data = bytes(data)
        if len(data) > MAX_RESOURCE_BYTES:
            raise UserError("资源超过 100 MB。")
        name = _clean_name(name)
        media_type = _clean_media_type(media_type, name)
        if kind is None:
            kind = infer_kind(name, media_type)
        if kind not in KINDS:
            raise UserError("不支持的资源类型。")
        if source not in SOURCES:
            source = "user"
        key = self._source_key(source_key)
        digest = hashlib.sha256(data).hexdigest()

        with self.lock:
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                resource_id = None
                version = 1
                if key is not None:
                    row = db.execute(
                        "SELECT id FROM resource WHERE source_key=?", (key,)
                    ).fetchone()
                    if row is not None:
                        resource_id = row["id"]
                        latest = db.execute(
                            "SELECT version,digest,inline_visual,kind,name,media_type FROM resource_version"
                            " WHERE id=? ORDER BY version DESC LIMIT 1",
                            (resource_id,),
                        ).fetchone()
                        if (latest is not None and latest["digest"] == digest
                                and latest["inline_visual"] == int(inline_visual)
                                and latest["kind"] == kind and latest["name"] == name
                                and latest["media_type"] == media_type):
                            item = self._metadata(db, resource_id, latest["version"])
                            self._restore_original(item, data)
                            return item
                        version = (latest["version"] if latest else 0) + 1
                        db.execute(
                            "UPDATE resource SET kind=? WHERE id=?", (kind, resource_id)
                        )
                if resource_id is None:
                    resource_id = str(uuid4())
                    db.execute(
                        "INSERT INTO resource(id,kind,source,source_key) VALUES (?,?,?,?)",
                        (resource_id, kind, source, key),
                    )
                relative = f"{resource_id}/{version}.bin"
                target = self.root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                try:
                    self._write(target, data)
                    db.execute(
                        "INSERT INTO resource_version"
                        "(id,version,name,media_type,size,digest,path,inline_visual,kind)"
                        " VALUES (?,?,?,?,?,?,?,?,?)",
                        (resource_id, version, name, media_type, len(data), digest, relative, int(inline_visual), kind),
                    )
                except Exception:
                    target.unlink(missing_ok=True)
                    raise
            return self.metadata(resource_id, version)

    def _restore_original(self, item, data):
        # Only called after matching incoming bytes to the immutable version's
        # digest. Reuse ordinary verification, including the bounded range cache.
        try:
            self.read(item["id"], item["version"], length=0)
            return
        except UserError:
            expected = f"{item['id']}/{item['version']}.bin"
            target = self.root / expected
            if item["path"] != expected or target.resolve() != target:
                raise
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            self._write(target, data)
        except OSError as exc:
            raise UserError("无法恢复这份资源，请检查本地存储。") from exc

    def register_for_message(
        self, message_id, data, name, kind=None, media_type=None, source="user"
    ):
        ref = self.register(data, name, kind, media_type, source)
        try:
            self.attach(message_id, ref["id"], ref["version"])
        except Exception:
            self._discard(ref["id"], ref["version"])
            raise
        return ref

    def register_web_artifact(self, run, name, html, *, previous_id=None, previous_version=1, assets=None, inline_visual=False):
        """将自包含网页作为对话产物保存；调用者不能指定磁盘位置。"""
        if not isinstance(html, str) or not html.strip():
            raise UserError("请提供要预览的 HTML 内容。")
        data = html.encode("utf-8")
        if len(data) > MAX_IMPORT_BYTES:
            raise UserError("网页产物超过 20 MB。")
        name = _clean_name(name)
        if not name.lower().endswith((".html", ".htm")):
            name = _clean_name(name + ".html")
        if assets:
            from .file_delivery import safe_filename
            from .web_bundle import BundleError, bundle_html

            if not isinstance(assets, dict) or len(assets) > 16:
                raise UserError("网页最多携带 16 个文本素材。")
            entry_name = safe_filename(name)
            files = {entry_name.casefold(): (entry_name, data)}
            used = len(data)
            for filename, content in assets.items():
                filename = safe_filename(filename)
                if filename.casefold() in files or not isinstance(content, str):
                    raise UserError("网页素材名称重复或内容不是文本。")
                blob = content.encode("utf-8")
                used += len(blob)
                if used > MAX_IMPORT_BYTES:
                    raise UserError("网页与素材合计超过 20 MB。")
                files[filename.casefold()] = (filename, blob)
            with tempfile.TemporaryDirectory(prefix=".web-artifact-", dir=self.root) as temporary:
                root = Path(temporary)
                for filename, blob in files.values():
                    (root / filename).write_bytes(blob)
                try:
                    data = bundle_html(root / entry_name, root)
                except BundleError as exc:
                    raise UserError(str(exc)) from exc
        key = "artifact-web:" + str(uuid4())
        if previous_id is not None:
            previous_id = self._identifier(previous_id)
            previous_version = self._version(previous_version)
            if not self.allowed(previous_id, previous_version):
                raise UserError("找不到可更新的网页产物。")
            with self.store.connect() as db:
                row = db.execute(
                    "SELECT source_key FROM resource WHERE id=? AND kind='web' AND source='assistant'",
                    (previous_id,),
                ).fetchone()
            if row is None or not (row["source_key"] or "").startswith("artifact-web:"):
                raise UserError("只能更新云仪生成的对话网页。")
            key = row["source_key"]
        ref = self.register(
            data, name, kind="web", media_type="text/html", source="assistant", source_key=key,
            inline_visual=inline_visual,
        )
        self.attach_run(run, ref["id"], ref["version"])
        return ref

    def register_path(self, path, *, workdir=None, source="assistant", run=None, name=None):
        """登记工作目录或用户主目录中的文件；越界路径一律拒绝。"""
        root = Path(workdir).resolve() if workdir else Path.home().resolve()
        target = Path(path)
        target = (target if target.is_absolute() else root / target).resolve()
        if target != root and root not in target.parents:
            raise UserError("只能登记已授权目录内的文件。")
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            raise UserError("没有找到这个文件。")
        if target.suffix.lower() in (".html", ".htm") and source == "assistant":
            from .web_bundle import BundleError, bundle_html

            try:
                data = bundle_html(target, target.parent)
            except BundleError as exc:
                raise UserError(str(exc)) from None
        else:
            if target.stat().st_size > MAX_RESOURCE_BYTES:
                raise UserError("资源超过 100 MB。")
            data = target.read_bytes()
        key = "file:" + os.path.normcase(str(target))
        # The optional label changes what users see, not the type or bytes of
        # the source file. Keep typed previews even for an extensionless label.
        media_type = _clean_media_type(None, target.name)
        ref = self.register(data, name or target.name, kind=infer_kind(target.name, media_type),
                            media_type=media_type, source=source, source_key=key)
        if run is not None:
            self.attach_run(run, ref["id"], ref["version"])
        return ref

    # ---- 读取 ----

    def metadata(self, resource_id, version=1):
        with self.store.connect() as db:
            return self._metadata(db, self._identifier(resource_id), self._version(version))

    @staticmethod
    def _metadata(db, resource_id, version):
        row = db.execute(
            """SELECT r.id,v.kind,r.source,v.version,v.name,v.media_type,v.size,v.digest,v.path,v.inline_visual
               FROM resource r JOIN resource_version v ON v.id=r.id
               WHERE r.id=? AND v.version=?""",
            (resource_id, version),
        ).fetchone()
        if row is None:
            raise UserError("找不到此资源。")
        return dict(row)

    def read(self, resource_id, version=1, start=0, length=MAX_RESOURCE_BYTES):
        if (
            not isinstance(start, int) or not isinstance(length, int)
            or isinstance(start, bool) or isinstance(length, bool)
            or start < 0 or length < 0
        ):
            raise UserError("资源读取范围无效。")
        item = self.metadata(resource_id, version)
        path = (self.root / item["path"]).resolve()
        if self.root not in path.parents or not path.is_file():
            raise UserError("此资源当前不可读取。")
        with path.open("rb") as stream:
            size = item["size"]
            offset = min(start, size)
            count = min(length, MAX_RESOURCE_BYTES, size - offset)
            # Check the exact opened file, not a pathname that might change between
            # preflight and read. Bound verification to the registered byte count.
            def signature():
                stat = os.fstat(stream.fileno())
                return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns

            initial = signature()
            failure = "资源文件不完整或已变化，恢复原文件后可重试。"
            if initial[2] != size:
                raise UserError(failure)

            full = offset == 0 and count == size
            key = (item["id"], item["version"], item["digest"])
            with self.lock:
                verified = not full and self._verified_ranges.get(key) == initial
            if not full and not verified:
                hasher = hashlib.sha256()
                remaining = size
                while remaining:
                    block = stream.read(min(remaining, 1024 * 1024))
                    if not block:
                        raise UserError(failure)
                    hasher.update(block)
                    remaining -= len(block)
                if hasher.hexdigest() != item["digest"]:
                    raise UserError(failure)

            stream.seek(offset)
            data = stream.read(count)
            if len(data) != count or (full and hashlib.sha256(data).hexdigest() != item["digest"]) or signature() != initial:
                raise UserError(failure)
            if not full and not verified:
                with self.lock:
                    if key not in self._verified_ranges and len(self._verified_ranges) >= 64:
                        self._verified_ranges.pop(next(iter(self._verified_ranges)))
                    self._verified_ranges[key] = initial
            return data

    def allowed(self, resource_id, version=1):
        """资源是否已关联到对话或正在执行的回答。"""
        resource_id = self._identifier(resource_id)
        version = self._version(version)
        with self.store.connect() as db:
            return db.execute(
                "SELECT 1 FROM message_resource WHERE resource=? AND version=?"
                " UNION ALL SELECT 1 FROM run_resource WHERE resource=? AND version=?"
                " LIMIT 1",
                (resource_id, version, resource_id, version),
            ).fetchone() is not None

    # ---- 关联 ----

    def attach(self, message_id, resource_id, version=1, position=None):
        resource_id = self._identifier(resource_id)
        version = self._version(version)
        self.metadata(resource_id, version)
        with self.store.connect() as db:
            if db.execute("SELECT 1 FROM message WHERE id=?", (message_id,)).fetchone() is None:
                raise UserError("找不到关联消息。")
            existing = db.execute(
                "SELECT position FROM message_resource WHERE message=? AND resource=? AND version=?",
                (message_id, resource_id, version),
            ).fetchone()
            if existing is not None:
                return existing["position"]
            position = self._next_position(
                db, "message_resource", "message", message_id, position
            )
            db.execute(
                "INSERT INTO message_resource(message,resource,version,position) VALUES (?,?,?,?)",
                (message_id, resource_id, version, position),
            )
            return position

    def attach_run(self, run, resource_id, version=1, position=None):
        resource_id = self._identifier(resource_id)
        version = self._version(version)
        self.metadata(resource_id, version)
        with self.store.connect() as db:
            if db.execute("SELECT 1 FROM agent_run WHERE id=?", (run,)).fetchone() is None:
                raise UserError("找不到关联执行。")
            existing = db.execute(
                "SELECT position FROM run_resource WHERE run=? AND resource=? AND version=?",
                (run, resource_id, version),
            ).fetchone()
            if existing is not None:
                return existing["position"]
            position = self._next_position(db, "run_resource", "run", run, position)
            db.execute(
                "INSERT INTO run_resource(run,resource,version,position) VALUES (?,?,?,?)",
                (run, resource_id, version, position),
            )
            return position

    @staticmethod
    def _next_position(db, table, column, owner, position):
        count = db.execute(
            f"SELECT COUNT(*) FROM {table} WHERE {column}=?", (owner,)
        ).fetchone()[0]
        if count >= 32:
            raise UserError("一条消息最多关联 32 个资源。")
        if position is None:
            return db.execute(
                f"SELECT COALESCE(MAX(position),-1)+1 FROM {table} WHERE {column}=?",
                (owner,),
            ).fetchone()[0]
        if not isinstance(position, int) or position < 0:
            raise UserError("资源位置无效。")
        if db.execute(
            f"SELECT 1 FROM {table} WHERE {column}=? AND position=?", (owner, position)
        ).fetchone():
            raise UserError("该位置已有资源。")
        return position

    def for_message(self, message_id):
        with self.store.connect() as db:
            return self._refs(db, "message_resource", "message", message_id)

    @staticmethod
    def message_refs(db, message_ids):
        """一页消息一次查询；与流式回复共用资源引用序列化。"""
        ids = [message_id for message_id in message_ids if isinstance(message_id, int)]
        if not ids:
            return {}
        slots = ",".join("?" for _ in ids)
        rows = db.execute(
            f"""SELECT mr.message AS owner,r.id,mr.version,v.kind,v.name,v.inline_visual
                FROM message_resource mr
                JOIN resource r ON r.id=mr.resource
                JOIN resource_version v ON v.id=mr.resource AND v.version=mr.version
                WHERE mr.message IN ({slots})
                ORDER BY mr.message,mr.position""",
            ids,
        )
        result = {message_id: [] for message_id in ids}
        for row in rows:
            item = Resources._visual_ref(row)
            result[item.pop("owner")].append(item)
        return result

    def for_run(self, run):
        with self.store.connect() as db:
            return self._refs(db, "run_resource", "run", run)

    def for_question_run(self, question):
        """正在生成的回答已登记的资源；用于流式快照。"""
        with self.store.connect() as db:
            row = db.execute(
                "SELECT MAX(id) FROM agent_run WHERE question=?", (question,)
            ).fetchone()
            if row is None or row[0] is None:
                return []
            return self._refs(db, "run_resource", "run", row[0])

    def for_turn(self, question):
        """同一轮问答可引用的资源：用户附件、回答资源和本轮执行登记。"""
        with self.store.connect() as db:
            rows = db.execute(
                """SELECT r.id,mr.version,v.kind,v.name,v.inline_visual
                   FROM message_resource mr
                   JOIN resource r ON r.id=mr.resource
                   JOIN resource_version v ON v.id=mr.resource AND v.version=mr.version
                   WHERE mr.message=? OR mr.message IN
                     (SELECT id FROM message WHERE reply_to=?)
                   UNION ALL
                   SELECT r.id,rr.version,v.kind,v.name,v.inline_visual
                   FROM run_resource rr
                   JOIN resource r ON r.id=rr.resource
                   JOIN resource_version v ON v.id=rr.resource AND v.version=rr.version
                   WHERE rr.run IN (SELECT id FROM agent_run WHERE question=?)
                   ORDER BY name""",
                (question, question, question),
            )
            return self._dedupe([self._visual_ref(row) for row in rows])

    def attach_run_refs(self, run, message_id):
        """回答落库后把执行期间登记的资源复制为消息引用。"""
        refs = self.for_run(run)
        for ref in refs:
            self.attach(message_id, ref["id"], ref["version"])
        return refs

    def has_text_paragraph(self, ref, paragraph):
        if (type(paragraph) is not int or not 1 <= paragraph <= 9999
                or ref["kind"] != "document" or not ref["name"].lower().endswith(".txt")):
            return False
        limit = 512 * 1024
        try:
            data = self.read(ref["id"], ref["version"], 0, limit + 1)
            if len(data) > limit:
                return False
            text = data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
        except (UserError, UnicodeDecodeError, OSError):
            return False
        chunks = (part for part in re.split(r"\n[ \t]*\n(?:[ \t]*\n)*", text) if part.strip())
        return sum(1 for _ in chunks) >= paragraph

    def link_body(self, body, question, reply=None):
        """只保留本轮确实登记过的资源链接，其余降级为普通文字。"""
        if not isinstance(body, str) or "resource:" not in body:
            return body
        allowed = {(ref["id"], ref["version"]): ref for ref in self.for_turn(question)}

        def replace(match):
            marker, label, resource_id, version, paragraph = match.groups()
            reference = (resource_id.lower(), int(version or 1))
            if reference not in allowed:
                return label
            if paragraph and (marker or not version or not self.has_text_paragraph(allowed[reference], int(paragraph))):
                return label
            if reply is not None:
                try:
                    self.attach(reply, *reference)
                except UserError:
                    # 单条消息的资源上限只影响展示，不让整条回答失败。
                    pass
            location = f"#p{paragraph}" if paragraph else ""
            return f"{marker}[{label}](resource:{reference[0]}/{reference[1]}{location})"

        return _RESOURCE_LINK.sub(replace, body)

    # ---- 内部 ----

    @staticmethod
    def _refs(db, table, column, owner):
        rows = db.execute(
            f"""SELECT r.id,t.version,v.kind,v.name,v.inline_visual
                FROM {table} t
                JOIN resource r ON r.id=t.resource
                JOIN resource_version v ON v.id=t.resource AND v.version=t.version
                WHERE t.{column}=? ORDER BY t.position""",
            (owner,),
        )
        return [Resources._visual_ref(row) for row in rows]

    @staticmethod
    def _visual_ref(row):
        ref = dict(row)
        if not ref["inline_visual"]:
            ref.pop("inline_visual")
        else:
            ref["inline_visual"] = True
        return ref

    @staticmethod
    def _dedupe(items):
        kept = {}
        for item in items:
            kept.setdefault((item["id"], item["version"]), item)
        return list(kept.values())

    @staticmethod
    def _identifier(resource_id):
        if not isinstance(resource_id, str) or not _RESOURCE_ID.fullmatch(resource_id):
            raise UserError("资源标识无效。")
        return resource_id.lower()

    @staticmethod
    def _version(version):
        if not isinstance(version, int) or isinstance(version, bool) or not 1 <= version <= 1_000_000:
            raise UserError("资源版本无效。")
        return version

    @staticmethod
    def _source_key(source_key):
        if source_key is None:
            return None
        if not isinstance(source_key, str) or not source_key or len(source_key) > 1000:
            raise UserError("资源来源无效。")
        return source_key

    @staticmethod
    def _write(target, data):
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
            temp_name = temp.name
            try:
                temp.write(data)
                temp.flush()
                os.fsync(temp.fileno())
            except Exception:
                temp.close()
                Path(temp_name).unlink(missing_ok=True)
                raise
        os.replace(temp_name, target)

    def _discard(self, resource_id, version):
        """关联失败时移除刚登记且没有其他引用的版本。"""
        with self.lock, self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute(
                "SELECT 1 FROM message_resource WHERE resource=? AND version=?"
                " UNION ALL SELECT 1 FROM run_resource WHERE resource=? AND version=?",
                (resource_id, version, resource_id, version),
            ).fetchone():
                return
            row = db.execute(
                "SELECT path FROM resource_version WHERE id=? AND version=?",
                (resource_id, version),
            ).fetchone()
            if row is None:
                return
            db.execute(
                "DELETE FROM resource_version WHERE id=? AND version=?", (resource_id, version)
            )
            if db.execute(
                "SELECT 1 FROM resource_version WHERE id=?", (resource_id,)
            ).fetchone() is None:
                db.execute("DELETE FROM resource WHERE id=?", (resource_id,))
            path = (self.root / row["path"]).resolve()
            if self.root in path.parents:
                path.unlink(missing_ok=True)
                parent = path.parent
                if parent != self.root and parent.is_dir() and not any(parent.iterdir()):
                    parent.rmdir()
