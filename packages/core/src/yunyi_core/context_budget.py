"""模型窗口的预算与供应商无关的本地估算。"""

from dataclasses import dataclass

DEFAULT_CONTEXT_WINDOW = 262144


@dataclass(frozen=True)
class ContextBudget:
    window: int = DEFAULT_CONTEXT_WINDOW

    @property
    def compact(self) -> bool:
        return self.input < 8192

    @property
    def output(self) -> int:
        return max(4096, self.window // 5)

    @property
    def tools(self) -> int:
        return self.window // 10

    @property
    def input(self) -> int:
        return self.window - self.output - self.tools

    @property
    def memory(self) -> int:
        return min(4000, self.input // 10)


def estimate_tokens(text: str) -> int:
    """按 UTF-8 字节保守估算文本，调用方另计协议开销。"""
    return len(text.encode("utf-8"))
