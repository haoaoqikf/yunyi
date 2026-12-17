"""HTTP model inputs and local source documents for the isolated release rehearsal."""

import json
import re
from time import monotonic, sleep

from yunyi_core.resources import Resources
from yunyi_core.storage import Store, message


def pdf_bytes(pages):
    refs = " ".join(f"{i + 3} 0 R" for i in range(pages))
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>",
               f"<< /Type /Pages /Kids [{refs}] /Count {pages} >>".encode()]
    for i in range(pages):
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents {pages + i + 3} 0 R >>".encode())
    for i in range(pages):
        stream = f"0.2 0.{i + 1} 0.3 rg 10 10 280 180 re f".encode()
        objects.append(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream))
    result = bytearray(b"%PDF-1.4\n")
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(len(result))
        result += b"%d 0 obj\n%s\nendobj\n" % (index, obj)
    xref = len(result)
    result += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        result += b"%010d 00000 n \n" % offset
    return bytes(result + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref))


def steps(data):
    store = Store(data)
    resources = Resources(store)
    for name, pages in (("release-handbook.pdf", 8), ("rollback-handbook.pdf", 2)):
        ref = resources.register(pdf_bytes(pages), name, kind="pdf")
        with store.connect() as db:
            question = message(db, "用户", f"发布资料：{name}")
            reply = message(db, "云仪", "已附上发布资料。", reply_to=question, detail={})
        resources.attach(reply, ref["id"], ref["version"])

    broken = {"body": "准备检查发布闸门。", "title": "发布流程", "lanes": 1,
              "nodes": [{"id": "start", "label": "核对变更清单", "rank": 0, "lane": 0, "shape": "terminal"},
                        {"id": "end", "label": "等待人工评审", "rank": 1, "lane": 0, "shape": "terminal"}],
              "edges": [{"source": "start", "target": "missing-release-node"}], "tail": ""}
    valid = {**broken, "edges": [{"source": "start", "target": "end"}]}
    attempts = {"classify": 0, "flow": 0, "report": 0, "interrupted": 0, "retry": 0, "combined": 0}

    def route(body):
        text = next(m["content"] for m in reversed(body["messages"]) if m["role"] == "user")
        expected = {item["function"]["name"] for item in body.get("tools", [])}
        if "repair_native_diagram" in expected:
            assert expected <= {"repair_native_diagram", "diagram_requires_web"}, "自动补图不得拥有业务/写入工具"
            assert json.loads(text)["request"].startswith("发布评审己：")
            with (data / "release-requests").open("a", encoding="utf-8") as logger:
                logger.write("auto-repair\n")
            # Exercise the manual repair for a report that automatic recovery
            # couldn't repair; don't simulate a disconnected provider.
            return {"kind": "tool", "name": "repair_native_diagram", "args": {"diagrams": []}}
        # Previous prompt names also occur in the reference history; identify the
        # exact current prompt field rather than scanning copied history.
        match = re.search(r'"(?:问题|原问题)":\s*"发布评审([甲乙丙丁戊己])：', str(text))
        assert match, "未知发布评审请求"
        category = dict(zip("甲乙丙丁戊己", ("classify", "flow", "report", "interrupted", "retry", "combined")))[match[1]]
        attempts[category] += 1
        with (data / "release-requests").open("a", encoding="utf-8") as logger:
            logger.write(category + "\n")
        if category == "classify":
            return {"kind": "text", "text": "已归类：2 项接口回归失败、1 项环境波动。禁止部署。", "delay": 2}
        if category == "flow":
            return {"kind": "text", "text": "{\"nodes\":\"missing-release-node\",\"edges\":[", "delay": 25}
        if category == "report":
            if any(m["role"] == "tool" for m in body["messages"]):
                return {"kind": "text", "text": "发布评审报告已经生成，未执行部署。"}
            deadline = monotonic() + 30
            while not (data / "report-ready").is_file() and monotonic() < deadline:
                sleep(0.03)
            assert (data / "report-ready").is_file()
            return {"kind": "tool", "name": "create_text_artifact", "args": {
                "name": "release-review.md", "content": "# 发布评审报告\n\n不部署；2 项接口回归失败。",
            }}
        if category == "interrupted":
            return {"kind": "text", "text": "写报告前先核对版本。", "delay": 40}
        if category == "combined":
            if "只补做原回答缺失的流程图" in text:
                assert expected == {"deliver_flowchart"}, "修复不得拥有业务/写入工具"
                return {"kind": "tool", "name": "deliver_flowchart", "args": valid}
            if attempts["combined"] == 1:
                return {"kind": "tool", "name": "create_text_artifact", "args": {
                    "name": "combined-release.md", "content": "# 综合审阅\n\n发布未执行。",
                }}
            assert attempts["combined"] == 2, "无权重放原模型业务回合"
            envelope = {"body": "综合评审已保存：按变更清单核对失败项，再等待人工评审。",
                        "component": {"type": "panel", "title": "发布图", "state": [],
                                      "layout": {"type": "diagram", "kind": "flow", "lanes": "broken"}}}
            return {"kind": "text", "text": json.dumps(envelope, ensure_ascii=False)}
        args = broken if attempts["retry"] <= 2 else valid
        return {"kind": "tool", "name": "deliver_flowchart", "args": args}

    return [route] * 18
