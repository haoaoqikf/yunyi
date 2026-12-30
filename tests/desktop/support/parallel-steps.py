"""Two controlled streaming model requests with independent lifetimes."""

import json


def steps(data):
    def first(body):
        assert "任务甲：给一段独立回答" in json.dumps(body, ensure_ascii=False)
        (data / "parallel-a").touch()
        return {"kind": "text", "text": "甲的第一段已经收到。", "delay": 70}

    def second(body):
        serialized = json.dumps(body, ensure_ascii=False)
        assert "任务乙：给另一段独立回答" in serialized
        # An unanswered in-progress prompt is not a prior conversational turn.
        assert "任务甲：给一段独立回答" not in serialized
        (data / "parallel-b").touch()
        return {"kind": "text", "text": "乙的独立回答已经收到。", "delay": 14}

    def fails_once(body):
        assert "验证原问题重试" in json.dumps(body, ensure_ascii=False)
        return {"kind": "http_error", "status": 400}

    def succeeds(body):
        assert "验证原问题重试" in json.dumps(body, ensure_ascii=False)
        return {"kind": "text", "text": "同一个问题已重新回答。"}

    def show_active(body):
        assert "汇总两条运行中的任务" in json.dumps(body, ensure_ascii=False)
        return {"kind": "tool", "name": "show_tasks", "args": {}}

    def crash_probe(body):
        assert "模拟核心意外退出" in json.dumps(body, ensure_ascii=False)
        with (data / "parallel-crash-probe").open("a", encoding="utf-8", newline="\n") as out:
            out.write("requested\n")
        return {"kind": "text", "text": "中断测试已开始。", "delay": 60}

    return [first, second, show_active, {"kind": "text", "text": "已展示两条执行中的任务。"},
            fails_once, succeeds, crash_probe]
