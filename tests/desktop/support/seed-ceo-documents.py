"""Register independent, synthetic document inputs; production owns display and persistence."""
import base64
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
contract_old = resources.register("条款 8\n\n并网后补交验收文本。".encode(), "供应合同条款.txt",
                                  kind="document", source_key="ceo-terms-versioned")
sections = [f"前置材料第 {i} 段。\n" + "附录原文，用于检查长文件滚动。\n" * 7 for i in range(1, 12)]
sections += ["条款 8：验收前提交带章报告。", "盲验尾部材料。"]
contract_new = resources.register("\r\n \r\n".join(p.rstrip().replace("\n", "\r\n") for p in sections).encode(), "供应合同条款.txt",
                                  kind="document", source_key="ceo-terms-versioned")
assert contract_old["id"] == contract_new["id"] and contract_new["version"] == contract_old["version"] + 1
contract_ref = f"resource:{contract_new['id']}/{contract_new['version']}"
with store.connect() as db:
    question = message(db, "用户", "核对供应合同的现行条款 8")
for version in (contract_old, contract_new):
    resources.attach(question, version["id"], version["version"])
body = resources.link_body(
    f"现行条款 8：验收前提交带章报告。\n\n"
    f"[读取当前条款]({contract_ref}#p12)\n\n"
    f"[对照前置材料]({contract_ref}#p3)\n\n"
    f"[不存在的段落]({contract_ref}#p99)", question)
assert f"{contract_ref}#p12" in body and f"{contract_ref}#p3" in body and f"{contract_ref}#p99" not in body
with store.connect() as db:
    linked = message(db, "云仪", body, reply_to=question)
resources.attach(linked, contract_new["id"], contract_new["version"])
out["contract"] = contract_new["id"]
out["grid_upload_base64"] = base64.b64encode(pdf((b"0 1 0", b"0 0 1", b"1 0 0"))).decode()
out["quality_upload_base64"] = base64.b64encode(pdf(captions=(b"", b"", b"Batch A-960 - Quality inspection"))).decode()
out["supplier_upload_base64"] = base64.b64encode(pdf(captions=(b"", b"Q-2026-B Clause 8 - Delivery terms", b""))).decode()
print(json.dumps(out))
