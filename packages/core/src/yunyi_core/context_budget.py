"""模型窗口的预算与供应商无关的本地估算。"""

from dataclasses import dataclass

DEFAULT_CONTEXT_WINDOW = 262144
MIN_COMPLETION_ROOM = 1024


@dataclass(frozen=True)
class ContextBudget:
    window: int = DEFAULT_CONTEXT_WINDOW
    max_output_tokens: int | None = None

    @property
    def compact(self) -> bool:
        return self.input < 24000

    @property
    def request_settings(self) -> dict:
        return {"max_tokens": self.max_output_tokens} if self.max_output_tokens is not None else {}

    @property
    def input(self) -> int:
        return self.window - min(self.max_output_tokens or MIN_COMPLETION_ROOM, MIN_COMPLETION_ROOM)

    @property
    def initial_tool_estimate(self) -> int:
        """每次请求都会发送的工具定义。紧凑模式只注册历史工具和轻量图形交付。

        数值依据实际请求校准，完整模式包含网页和后台任务工具，并保留余量；
        工具登记变化时由小窗口请求测试暴露偏差。
        """
        return 4200 if self.compact else 23500 if self.window <= 65536 else 22500


def estimate_tokens(text: str) -> int:
    """按 UTF-8 字节保守估算文本，调用方另计协议开销。"""
    return len(text.encode("utf-8"))
