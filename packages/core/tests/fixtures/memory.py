"""带可核对的原话证据的记忆候选，供核心与子进程回归共用。"""
def proposal(rule, evidence, **extra):
    return {"kind": "preference", "rule": rule, "target": None,
            "evidence": [{"id": id, "quote": text} for id, text in evidence],
            "sensitive": False, "inferred": False, "conflict": False, **extra}
