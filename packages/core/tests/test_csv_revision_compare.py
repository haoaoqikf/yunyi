from base64 import b64encode
from hashlib import sha256
import json
from time import monotonic, sleep

from yunyi_core.csv_workspace import initial_selection
from yunyi_core.service import Service


def test_csv_revision_diff_keeps_groups_removed_by_an_empty_result(tmp_path, vault):
    def upload(name, rows):
        raw = ("地区,部门,数额\n" + rows).encode()
        return [{"name": name, "content_base64": b64encode(raw).decode()}], sha256(raw).hexdigest()

    old, _ = upload("原CSV.csv", "华东,甲组,7\n华东,乙组,0\n华西,乙组,11\n")
    empty, empty_hash = upload("新CSV.csv", "华西,乙组,13\n")
    restored, _ = upload("恢复CSV.csv", "华东,甲组,8\n")
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        send = app.handlers["chat.send"]
        opened = send(text="打开 CSV 工作台", structured_files=old)["structured"]

        def current():
            until = monotonic() + 5
            while True:
                item = app.handlers["structured.get"](id=opened)["structuredAnalyses"][0]
                if item["status"] != "loading" or monotonic() >= until:
                    assert item["status"] == "complete", item["summary"]
                    return item
                sleep(0.01)

        def replace(shown, files):
            sent = send(text="更新 CSV", structured_id=opened, structured_version=shown["version"],
                        structured_files=files)
            assert sent["structured"] == opened
            return current()

        initial = current()
        settings = {**initial_selection(""), "group": "部门", "value": "数额", "filter": "地区", "equals": "华东"}
        app.handlers["structured.action"](id=opened, version=initial["version"], action="csv_view", payload=settings)
        before = current()
        blank = replace(before, empty)
        assert not blank["rows"]
        assert "没有匹配的记录" in blank["summary"]
        assert blank["evidence"][0]["sha256"] == empty_hash
        comparison = app.handlers["structured.compare"](id=opened, version=blank["version"])["comparison"]
        assert comparison is not None
        assert comparison["previous"] == before["version"]
        assert comparison["current"] == blank["version"]
        assert comparison["unchanged"] == 0
        assert [(c["label"], c["before"], c["after"], c["delta"]) for c in comparison["changes"]] == [
            ("甲组", "7", None, None), ("乙组", "0", None, None),
        ]
        assert blank["columns"] == before["columns"] and blank["selection"] == before["selection"]
        exported = comparison["newExport"]
        data = json.loads(app.resources.read(exported["id"], exported["version"]))
        assert not data["rows"] and data["evidence"][0]["sha256"] == empty_hash
        assert data["selection"] == settings | {"_kind": "csv"}

        again = replace(blank, restored)
        comparison = app.handlers["structured.compare"](id=opened, version=again["version"])["comparison"]
        assert comparison["previous"] == blank["version"]
        assert [(c["label"], c["before"], c["after"]) for c in comparison["changes"]] == [("甲组", None, "8")]
    finally:
        app.close()
