"""SDK capability for the same-host Worker workspace."""
from dataclasses import dataclass
from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.workspaces import WorkspaceBackend


@dataclass(kw_only=True)
class RemoteWorkspaceCapability(AbstractCapability):
    workspace: WorkspaceBackend
    id: str | None = "yunyi_worker_workspace"

    def get_workspace(self, ctx, *, ref):
        if ref is not None and ref != self.workspace.ref:
            return None
        return self.workspace
