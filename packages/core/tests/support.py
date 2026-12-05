"""测试辅助：只替换模型或供应商，保留对话、存储与解析链路。

端到端行为由 FakeProvider 驱动的真实运行时用例覆盖；StubRuntime 用于业务回归。
"""

from contextlib import contextmanager

from yunyi_core.agent.runtime import Outcome


@contextmanager
def harness(tmp_path, vault, api="openai", steps=None, *, context_window=262144, max_output_tokens=None):
    """真实 Service + 本地假供应商，模型调用走完整 HTTP 路径。"""
    from fixtures.fake_provider import FakeProvider

    from yunyi_core.service import Service

    provider = FakeProvider(api, steps or [])
    provider.__enter__()
    service = Service(tmp_path / "data", lambda *_: None, vault)
    model = {"id": "fake", "context_window": context_window}
    if max_output_tokens is not None:
        model["max_output_tokens"] = max_output_tokens
    try:
        pid = service.providers.save(
            {
                "name": "假供应商",
                "api": api,
                "base_url": provider.base_url,
                "models": [model],
            },
            key="fixture-key",
        )["id"]
        service.providers.select(pid, "fake")
        yield service, provider
    finally:
        service.close()
        provider.__exit__(None, None, None)


class StubRuntime:
    def __init__(self, model=None):
        self.model = model

    def set_model(self, model):
        self.model = model

    def answer(self, question, prompt, *, item, workdir, on_text, on_reset, on_activity, images=(), on_visual=None, cancellation_token=None):
        model = self.model
        if model is None:
            raise RuntimeError("未设置测试模型")
        if callable(model):
            text = model(prompt, on_text)
        else:
            text = model.answer(prompt)
            if text:
                on_text(text)
        return Outcome(run=1, text=text)

    def decide(self, run, tool_call_id, allow, on_text, on_reset, on_activity, cancellation_token=None):
        raise RuntimeError("测试替身不支持恢复")

    def cancel(self, run):
        return {}

    def close(self):
        pass
