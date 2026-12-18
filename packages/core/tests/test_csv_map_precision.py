from base64 import b64encode
from hashlib import sha256
from time import monotonic, sleep

from yunyi_core.service import Service


def test_csv_location_preview_keeps_gps_decimals_and_boundaries(tmp_path, vault):
    raw = (
        "站点,longitude,latitude\n"
        "上海,121.4737012,31.2304168\n"
        "精度样本,-179.123456789123,89.123456789123\n"
        "法定边界,180,90\n"
        "原点,0,0\n"
        "超出经度,180.000000000001,31\n"
        "超出纬度,121,90.000000000001\n"
        "未录入,121,\n"
        "非数字,121,31北\n"
    ).encode()
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        workspace = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "位置.csv", "content_base64": b64encode(raw).decode()},
        ])["structured"]
        until = monotonic() + 5
        while True:
            saved = app.handlers["structured.get"](id=workspace)["structuredAnalyses"][0]
            if saved["status"] != "loading" or monotonic() >= until:
                break
            sleep(0.01)
        assert saved["status"] == "complete", saved["summary"]
        points = saved["geography"]["points"]
        assert [(p["label"], p["longitude"], p["latitude"]) for p in points] == [
            ("上海", 121.4737012, 31.2304168), ("精度样本", -179.123456789123, 89.123456789123),
            ("法定边界", 180, 90), ("原点", 0, 0),
        ]
        assert [(x["label"], x["reason"]) for x in saved["geography"]["unlocated"]] == [
            ("超出经度", "invalid"), ("超出纬度", "invalid"), ("未录入", "missing"), ("非数字", "invalid"),
        ]
        rows = {r["key"]: r for r in saved["rows"]}
        original = rows[points[0]["rowKey"]]
        assert original["values"]["c1"] == "121.4737012" and original["values"]["c2"] == "31.2304168"
        source, = original["evidence"]
        assert source["locator"] == "CSV 第 2 行" and source["sha256"] == sha256(raw).hexdigest()
    finally:
        app.close()
