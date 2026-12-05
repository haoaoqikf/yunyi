"""Controlled cancellation probe of real Harness task control, with deterministic model fixtures."""
import asyncio

from pydantic_ai import Agent
from pydantic_ai.capabilities import AbstractCapability, on_event
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import DeltaToolCall, FunctionModel
from pydantic_ai_harness.sub_agents import (
    SubAgent, SubAgents, TaskCancelledEvent, TaskCompletedEvent, TaskControl, TaskStartedEvent,
)


def fixture_model(function):
    async def stream(messages, info):
        answer = await function(messages, info)
        if all(isinstance(part, ToolCallPart) for part in answer.parts):
            yield {i: DeltaToolCall(part.tool_name, part.args_as_json_str(), tool_call_id=part.tool_call_id)
                   for i, part in enumerate(answer.parts)}
        else:
            for part in answer.parts:
                yield part.content
    return FunctionModel(function, stream_function=stream)


async def check():
    ids = {}
    first_entered = asyncio.Event()
    second_entered = asyncio.Event()
    allow_b = asyncio.Event()
    never = asyncio.Event()
    outcomes = {}

    class Observe(AbstractCapability):
        @on_event(TaskStartedEvent)
        async def started(self, ctx, event):
            ids[event.agent_name] = event.task_id

        @on_event(TaskCancelledEvent)
        async def cancelled(self, ctx, event):
            outcomes[event.agent_name] = "cancelled"
            allow_b.set()

        @on_event(TaskCompletedEvent)
        async def completed(self, ctx, event):
            outcomes[event.agent_name] = event.output

    async def a_model(messages, info):
        first_entered.set()
        await never.wait()
        raise AssertionError("A should never finish normally")

    async def b_model(messages, info):
        second_entered.set()
        await allow_b.wait()
        return ModelResponse(parts=[TextPart("B completed")])

    round_no = 0

    async def orchestrator(messages, info):
        nonlocal round_no
        round_no += 1
        if round_no == 1:
            return ModelResponse(parts=[
                ToolCallPart("delegate_task", {"agent_name": side, "task": "核对", "background": True},
                             tool_call_id=f"start_{side}") for side in ("A_doc", "B_doc")
            ])
        if round_no == 2:
            await asyncio.gather(first_entered.wait(), second_entered.wait())
            return ModelResponse(parts=[ToolCallPart("cancel_task", {"task_id": ids["A_doc"], "force": True}, tool_call_id="cancel_a")])
        return ModelResponse(parts=[TextPart("Done")])

    delegates = [SubAgent(Agent(fixture_model(fn), name=side, description="只读核对"),
                          read_only=True, can_ask_questions=False)
                 for side, fn in (("A_doc", a_model), ("B_doc", b_model))]
    parent = Agent(fixture_model(orchestrator), name="cancel_probe",
                   capabilities=[SubAgents(agents=delegates, task_control=TaskControl()), Observe()])
    async with asyncio.timeout(10):
        await parent.run("验证只停止 A。")
    assert set(ids) == {"A_doc", "B_doc"} and ids["A_doc"] != ids["B_doc"]
    assert outcomes == {"A_doc": "cancelled", "B_doc": "B completed"}, outcomes
    print("PASS Pydantic AI Harness 0.77: force-cancel A only; B completed")


if __name__ == "__main__":
    asyncio.run(check())
