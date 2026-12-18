from base64 import b64encode
from hashlib import sha256
from time import monotonic, sleep

from yunyi_core.csv_workspace import initial_selection
from yunyi_core.service import Service


def test_csv_workbench_uses_mathematical_minus_without_rewriting_source(tmp_path, vault):
    original = "地区,实绩（元）\n甲,−12.5\n甲,4.5\n乙,0\n丙,\n".encode()
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        def aggregate(raw):
            workspace = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
                {"name": "实绩.csv", "content_base64": b64encode(raw).decode()},
            ])["structured"]

            def saved():
                until = monotonic() + 5
                while True:
                    item = app.handlers["structured.get"](id=workspace)["structuredAnalyses"][0]
                    if item["status"] != "loading" or monotonic() >= until:
                        return item
                    sleep(0.01)

            ready = saved()
            assert ready["status"] == "complete"
            selection = {**initial_selection(""), "group": "地区", "value": "实绩（元）"}
            app.handlers["structured.action"](id=workspace, version=ready["version"], action="csv_view", payload=selection)
            return ready, saved()

        raw, result = aggregate(original)
        assert result["status"] == "complete", result["summary"]
        assert [row["values"]["value"] for row in result["rows"]] == ["-8", "0", "—"]
        assert "实绩（元）合计：-8" in result["summary"]
        assert result["visual"]["layout"]["series"][0]["values"] == [-8, 0, None]
        assert result["visual"]["layout"]["y"]["unit"] == "元"
        assert raw["rows"][0]["values"]["c1"] == "−12.5"
        first = result["rows"][0]["evidence"][0]
        assert "−12.5" in first["excerpt"] and first["locator"] == "CSV 第 2 行"
        assert first["sha256"] == sha256(original).hexdigest()
        ref = first["resource"]
        assert app.resources.read(ref["id"], ref["version"]) == original

        _, malformed = aggregate("地区,实绩（元）\n甲,3−2\n".encode())
        assert malformed["status"] == "failed" and "第 2 行" in malformed["summary"]
        assert not malformed["rows"] and not malformed.get("visual")
    finally:
        app.close()
