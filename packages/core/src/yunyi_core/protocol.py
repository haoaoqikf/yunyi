import json
from pathlib import Path

from jsonschema import Draft7Validator

schema = Path(__file__).parent / "resources/v1.json"
if not schema.exists():
    schema = Path(__file__).parents[3] / "protocol/schemas/v1.json"
validator = Draft7Validator(json.loads(schema.read_text(encoding="utf-8")))


def envelope(kind, **payload):
    return {"version": 1, "kind": kind, **payload}
