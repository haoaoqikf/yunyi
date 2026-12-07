"""Explicit cross-source identity. No normalization or name-based inference."""

import re

TAG = "{urn:yunyi:batch-reminder:1}batch"
_IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}")


def pair(project_id, batch_id):
    if all(isinstance(value, str) and _IDENTIFIER.fullmatch(value) for value in (project_id, batch_id)):
        return project_id, batch_id
    return None
