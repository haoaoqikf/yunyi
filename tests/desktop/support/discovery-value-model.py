"""只替代模型回复，真实 Python 核心和 HTTP 供应商适配仍参与。"""

import json
from time import monotonic, sleep


def make_steps(data):
    def score(name, expected, behavior="select"):
        def reply(payload):
            assert not payload.get("tools"), "推荐必须为无工具独立调用"
            text = payload["messages"][-1]["content"]
            assert "https://" not in text and "fixture-private-phrase" not in text
            assert len(payload["messages"]) == 1
            request = json.loads(text.split("数据：\n", 1)[1])
            assert expected in request["task"]
            candidates = request["candidates"]
            assert len(candidates) <= 40
            assert len({item["id"] for item in candidates}) == len(candidates)
            found = next(x for x in candidates if x["title"] == "Keeping state after the inspector closes")
            assert "CSS" not in found["title"] and "CSS" not in found["summary"]
            assert any("CSS" in x["title"] for x in candidates)
            (data / f"discovery-ranked-{name}").touch()
            if behavior == "hold":
                deadline = monotonic() + 12
                while not (data / "discovery-release").exists() and monotonic() < deadline:
                    sleep(0.03)
                assert (data / "discovery-release").exists()
            if behavior == "offline":
                return {"kind": "http_error", "status": 400}
            result = [{"id": found["id"], "value": 3,
                       "evidence": "regression test reopens the inspector",
                       "next_step": "用复盘里的回归用例核对侧栏关闭后任务状态"}]
            if behavior == "empty":
                result = []
            if behavior == "invalid":
                result[0]["evidence"] = "fabricated origin"
            return {"kind": "text", "text": json.dumps(result, ensure_ascii=False)}
        return reply

    return [
        {"kind": "text", "text": "收到，先核对界面恢复。"},
        score("first", "恢复任务"),
        score("late", "旧任务", "hold"),
        score("new", "新话题任务", "empty"),
        score("fallback", "故障边界", "invalid"),
        score("offline", "服务不可用", "offline"),
        {"kind": "text", "text": "闲聊仍可正常回复。"},
        score("returned", "CSS 恢复任务"),
    ]


def score_fixture_cases(payload):
    content = payload["messages"][-1]["content"]
    if not isinstance(content, str) or not content.startswith("你是无工具的公开资讯筛选器。"):
        return None
    request = json.loads(content.split("数据：\n", 1)[1])
    task = " ".join((request.get("goal", ""), request["task"])).casefold()
    output = []
    phrases = (
        ("css", ("css compatibility", "lumenmesh")),
        ("incremental bundling", ("incremental bundling",)),
        ("browser isolation", ("browser isolation",)),
        ("novafleet", ("novafleet",)),
    )
    for row in request["candidates"]:
        for keyword, titles in phrases:
            if keyword in task and any(title in row["title"].casefold() for title in titles):
                output.append({"id": row["id"], "value": 3, "evidence": row["title"][:160],
                               "next_step": f"核对这条 {keyword} 更新对当前任务的实际影响"})
                break
    return {"kind": "text", "text": json.dumps(output, ensure_ascii=False)}


def dialogue_fixture(payload):
    content = payload["messages"][-1]["content"]
    if not isinstance(content, str) or not content.startswith("你判断这段近期对话"):
        return None
    request = json.loads(content.split("数据：\n", 1)[1])
    assert "fixture-private-phrase" not in content
    latest = request["turns"][-1]
    task = ""
    if "恢复任务" in latest:
        task = "CSS 侧栏关闭后恢复任务，需要找同类交互的回归证据"
    elif "WebView" in latest and "修复侧栏" in latest:
        task = "CSS 和 WebView 侧栏的滚动与焦点，需要核对修复"
    elif any(x in latest.casefold() for x in ("incremental bundling", "browser isolation", "novafleet", "css")) and any(
        x in latest for x in ("排查", "修复", "解决", "恢复", "研究", "工作", "分析", "在做")
    ):
        task = latest
    return {"kind": "text", "text": json.dumps(
        {"action": "explore" if task else "skip", "task": task[:120]}, ensure_ascii=False
    )}
