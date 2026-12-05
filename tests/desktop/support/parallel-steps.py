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
        return {"kind": "text", "text": "乙的独立回答已经收到。", "delay": 8}

    return [first, second]
