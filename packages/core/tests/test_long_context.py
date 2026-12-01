import json

from yunyi_core.conversation import Conversation
from yunyi_core.storage import Store, message


class Capture:
    def answer(self, prompt):
        self.source = json.loads(prompt.split("\n", 1)[1])["引用原文"]
        # 不回显待验证事实，下一次追问仍需从原始记录召回。
        return "收到。"


def test_repeated_questions_recover_distant_evidence_after_restart(store):
    filler = "与本次问题无关。" * 110
    with store.connect() as db:
        for turn in range(160):
            question = f"记录第 {turn} 次例会。"
            answer = f"第 {turn} 次例会待定。"
            detail = None
            if turn == 4:
                question = "云杉样本的移交时间后来怎么定的？"
                answer = "周四十七点整，白色封套。"
            elif turn == 71:
                answer = filler + "雾谷实验在锡盒第九格封存，然后签字。" + filler
            elif turn == 148:
                # 长表格和长步骤同屏，目标藏在长单元格中间。
                rows = [[f"材料{i}", "无关说明" * 70] for i in range(20)]
                rows[11][1] = "常规说明" * 48 + "砂钟工序须用银色夹具" + "后续说明" * 48
                detail = {"components": [
                    {"type": "steps", "title": "检查", "items": [
                        {"label": "准备", "detail": "按常规检查" * 120}
                    ]},
                    {"type": "comparison", "title": "物料参数",
                     "columns": ["材料名", "工序"], "rows": rows},
                ]}
            qid = message(db, "用户", question)
            message(db, "云仪", answer, reply_to=qid, detail=detail)

    model = Capture()
    probes = [
        ("云杉样本的移交时间是什么？", "周四十七点整"),
        ("雾谷实验封存在哪里？", "锡盒第九格"),
        ("砂钟工序需要什么夹具？", "银色夹具"),
    ]
    for sequence in (probes, probes[::-1], probes):
        chat = Conversation(Store(store.path.parent), model, lambda *_: None)
        for question, expected in sequence:
            chat.send(question)
            assert any(expected in row["body"] for row in model.source), question
            assert sum(len(row["body"]) for row in model.source) <= 24000
            ids = [row["id"] for row in model.source]
            assert ids == sorted(set(ids))


def test_initial_and_revised_value_return_together_after_switching_topics(store):
    with store.connect() as db:
        for turn in range(125):
            body = f"单独记录事项 {turn}"
            if turn == 10:
                body = "三个空档包括早上 10 分钟、午休 2 分钟、晚上 30 分钟。"
            if turn == 59:
                body = "午休改为 12 分钟，其他安排照旧。"
            if 70 <= turn < 100:
                body = f"请用一句话告诉我，第 {turn} 天如何安排阅读。"
            qid = message(db, "用户", body)
            message(db, "云仪", "已记录。", reply_to=qid)
            if turn == 10:
                original = qid
            elif turn == 59:
                updated = qid

    model = Capture()
    question = "回到刚才的阅读安排：午休从最初几分钟改成了几分钟？只用一句话。"
    for _ in range(4):
        chat = Conversation(Store(store.path.parent), model, lambda *_: None)
        chat.send(question)
        sources = {s["id"]: s["body"] for s in model.source}
        assert "午休 2 分钟" in sources[original]
        assert "改为 12 分钟" in sources[updated]
        chat.send("接下来聊聊别的事情")
