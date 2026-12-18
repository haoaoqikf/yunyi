from datetime import datetime, timedelta, timezone

from yunyi_core.service import Service
from yunyi_core.storage import message


def test_new_release_can_refill_a_vacancy_when_release_notes_url_is_reused(tmp_path, vault):
    app = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        # No provider, on-demand ranking or external feed. This is the stored
        # feed result through the same timeline contract used by the UI.
        stamp = datetime.now(timezone.utc)
        url = "https://example.org/graphkit/releases"
        changes = ("GraphKit 1.0 released", "GraphKit 2.0 released")
        summary = "Adds WebView support and fixes output compatibility."
        with app.store.connect() as db:
            message(db, "用户", "GraphKit 与 WebView 的兼容性")
            db.execute(
                "INSERT INTO discovery_signal(url,feed,title,summary,published) VALUES (?,?,?,?,?)",
                (url, "GraphKit", changes[0], summary, (stamp - timedelta(hours=1)).isoformat()),
            )

        def visible():
            return app.handlers["timeline"]()["discovery"]["items"]

        first, = visible()
        assert first["title"] == changes[0]
        with app.store.connect() as db:
            db.execute("UPDATE discovery_signal SET title=?, published=? WHERE url=?",
                       (changes[1], stamp.isoformat(), url))
            # Another write-up of the same new release is still not a second card.
            db.execute(
                "INSERT INTO discovery_signal(url,feed,title,summary,published) VALUES (?,?,?,?,?)",
                ("https://example.org/republished", "Mirror", changes[1], summary,
                 (stamp - timedelta(minutes=1)).isoformat()),
            )

        items = visible()
        assert [item["title"] for item in items] == list(changes)
        assert {item["source"]["url"] for item in items} == {url}
        assert items[0] == first
        assert visible() == items
    finally:
        app.close()
