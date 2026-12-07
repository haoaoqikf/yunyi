"""固定的只读公开来源。检索、相关性判断和会话数据均留在本机。"""

import html
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

from .batch_identity import TAG, pair


@dataclass(frozen=True)
class Feed:
    label: str
    url: str
    hosts: tuple[str, ...]


FEEDS = (
    Feed("OpenAI", "https://openai.com/news/rss.xml", ("openai.com",)),
    Feed("GitHub Blog", "https://blog.github.com/feed/", ("blog.github.com", "github.blog")),
    Feed("Google AI Blog", "https://blog.google/innovation-and-ai/technology/ai/rss/", ("blog.google",)),
    Feed("Chromium Blog", "https://blog.chromium.org/feeds/posts/default?alt=rss", ("blog.chromium.org",)),
)
MAX_BYTES = 2 * 1024 * 1024
FRESH = timedelta(days=7)


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise HTTPError(req.full_url, code, "feed redirect rejected", headers, fp)


def fetch_feed(url):
    with build_opener(_NoRedirect()).open(Request(url, headers={
        "User-Agent": "Yunyi/1.0",
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml",
    }), timeout=8) as response:
        return response.read(MAX_BYTES + 1)


def plain(value, limit):
    value = html.unescape(value[:limit * 8])
    value = re.sub(r"<[^>]{0,512}>", " ", value)
    value = "".join(c if c.isprintable() else " " for c in value)
    return " ".join(value.split())[:limit]


def _article_url(value, hosts):
    try:
        if not isinstance(value, str) or len(value) > 1500 or any(c.isspace() or c in '<>"`\\' for c in value):
            return None
        parts = urlsplit(value)
        if (parts.scheme != "https" or parts.hostname not in hosts or parts.username is not None
                or parts.password is not None or parts.port is not None):
            return None
        # 官方文章使用路径标识；追踪参数和碎片不是新的发现。
        if not parts.path.strip("/"):
            return None
        return urlunsplit(("https", parts.hostname, parts.path, "", ""))
    except ValueError:
        return None


def _date(value):
    try:
        try:
            stamp = datetime.fromisoformat(value)
        except ValueError:
            stamp = parsedate_to_datetime(value)
        return stamp.astimezone(timezone.utc) if stamp.tzinfo else None
    except (TypeError, ValueError, OverflowError):
        return None


def parse_feed(feed, content, now):
    if (not isinstance(content, bytes) or len(content) > MAX_BYTES
            or re.search(br"<!\s*(?:DOCTYPE|ENTITY)|\x00", content, re.I)):
        raise ValueError("feed document not supported")
    root = ElementTree.fromstring(content)
    root_kind = root.tag.rsplit("}", 1)[-1]
    if root_kind not in {"rss", "feed"}:
        raise ValueError("expected RSS or Atom feed")
    rows = root.findall("./channel/item") if root_kind == "rss" else root.findall("./{*}entry")
    for row in rows[:35]:
        fields = {}
        for child in row:
            key = child.tag.rsplit("}", 1)[-1]
            if key == "link":
                if child.get("rel", "alternate") == "alternate":
                    fields.setdefault("link", child.get("href") or child.text or "")
            elif key in {"title", "description", "summary", "published", "updated", "pubDate"}:
                fields.setdefault(key, "".join(child.itertext()))
        stamp = _date(fields.get("published") or fields.get("pubDate") or fields.get("updated") or "")
        if not stamp or not now - FRESH <= stamp <= now + timedelta(minutes=5):
            continue
        url = _article_url(fields.get("link"), feed.hosts)
        title = plain(fields.get("title", ""), 120)
        if url and title:
            bindings = row.findall(TAG)
            identity = pair(bindings[0].get("project_id"), bindings[0].get("batch_id")) if len(bindings) == 1 else None
            yield url, feed.label, title, plain(fields.get("description") or fields.get("summary", ""), 650), stamp.isoformat(), identity
