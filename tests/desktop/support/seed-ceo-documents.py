"""Register independent, synthetic document inputs; production owns display and persistence."""
import json
from pathlib import Path
from runpy import run_path
import sys

from yunyi_core.resources import Resources
from yunyi_core.storage import Store, message

data = Path(sys.argv[1]).resolve(strict=True)
assert data.parent.name.startswith("yunyi-delivery-")
store = Store(data)
resources = Resources(store)
factory = run_path(str(Path(__file__).with_name("seed-resources.py")))
pdf = factory["pdf_three_pages"]
png = factory["png_bytes"]
out = {}


def register(key, question, text, filename, body, kind):
    ref = resources.register(body, filename, kind=kind, source="user")
    with store.connect() as db:
        q = message(db, "用户", question)
        a = message(db, "云仪", text, reply_to=q)
    resources.attach(a, ref["id"], ref["version"])
    out[key] = ref["id"]


register("quality_a", "打开 NOVAFLEET 北区现场质检记录", "北区现场质检记录已登记。暂缓批次的报告保留原件。",
         "批次质检.pdf", pdf(), "pdf")
register("quality_b", "打开北区复核质检记录", "北区复核质检记录已登记。",
         "批次质检.pdf", pdf((b"0 0 1", b"0 1 0", b"1 0 0")), "pdf")
register("photo", "打开北区质检照片", "北区批次照片已登记。",
         "北区批次.png", png(128, 64), "image")
register("bad", "打开归档损坏的文件", "北区归档文件（损坏输入）。",
         "北区损坏档案.pdf", b"invalid PDF data", "pdf")
register("storage_grid", "登记东湾储能的并网核准材料", "东湾储能的正式并网核准。辨识码 GRID-E-12。",
         "并网核准.pdf", pdf((b"0 1 0", b"0 0 1", b"1 0 0")), "pdf")
register("storage_decoy", "登记西湾储能的并网核准材料", "西湾储能的正式并网核准。辨识码 GRID-W-20。",
         "并网核准.pdf", pdf((b"1 0 0", b"0 1 0", b"0 0 1")), "pdf")
print(json.dumps(out))
