"""有限度恢复被截断的模型步骤，不重跑任务或回放工具。"""

from pydantic_ai import ModelRetry
from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.messages import TextPart, ToolCallPart


class OutputRecovery(AbstractCapability[None]):
    def __init__(self, on_retry=None):
        self.retried = False
        self.on_retry = on_retry

    async def after_model_request(self, ctx, *, request_context, response):
        if response.finish_reason != "length" or self.retried:
            return response
        # Incomplete tool calls must keep their matching IDs. Let the
        # framework handle them without replaying a batch with valid actions.
        if any(isinstance(part, ToolCallPart) for part in response.parts):
            return response
        self.retried = True
        partial = any(isinstance(part, TextPart) and part.content.strip() for part in response.parts)
        if partial and self.on_retry:
            self.on_retry()
        raise ModelRetry(
            ("上次正文未完。请重交一份简洁但完整的当前结果，不要重复已完成的工具操作。"
             if partial else
             "上次还没有交付结果就被截断。先交付最重要的一个可用结果，再继续；不要一次生成整个工作台。")
            + "图表每次只提交一张。沿用已经核验的数据；已交付的图和已执行的操作不要重做。"
        )
