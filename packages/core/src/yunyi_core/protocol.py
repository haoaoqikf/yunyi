import json
from pathlib import Path

from jsonschema import Draft7Validator

schema = Path(__file__).parent / "resources/v1.json"
if not schema.exists():
    schema = Path(__file__).parents[3] / "protocol/schemas/v1.json"
_schema = json.loads(schema.read_text(encoding="utf-8"))
validator = Draft7Validator(_schema)
COMPOSER_LIMITS = _schema["definitions"]["composerLimits"]["default"]


def envelope(kind, **payload):
    return {"version": 1, "kind": kind, **payload}
