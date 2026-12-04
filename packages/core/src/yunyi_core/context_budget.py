"""模型窗口的预算与供应商无关的本地估算。"""

from dataclasses import dataclass

DEFAULT_CONTEXT_WINDOW = 262144
DEFAULT_MAX_OUTPUT_TOKENS = 16384


@dataclass(frozen=True)
class ContextBudget:
    window: int = DEFAULT_CONTEXT_WINDOW
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS

    @property
    def compact(self) -> bool:
        return self.input < 8192

    @property
    def output(self) -> int:
        return min(self.max_output_tokens, max(4096, self.window // 5))

    @property
    def tools(self) -> int:
        return self.window // 10

    @property
    def input(self) -> int:
        return self.window - self.output - self.tools

    @property
    def memory(self) -> int:
        return min(4000, self.input // 10)

    @property
    def tool_definitions(self) -> int:
        """每次请求都会发送的工具定义。紧凑模式只注册历史工具。

        数值依据实际请求校准，完整模式包含网页和后台任务工具，并保留余量；
        工具登记变化时由小窗口请求测试暴露偏差。
        """
        return 900 if self.compact else 14000


def estimate_tokens(text: str) -> int:
    """按 UTF-8 字节保守估算文本，调用方另计协议开销。"""
    return len(text.encode("utf-8"))
