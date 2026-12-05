"""Cross-check the actual inspection projector over real-format fixture files."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from yunyi_core.errors import UserError
from inspection_review import apply, followup, initial_selection, matches, project


def test_fixture(directory):
    build = Path(__file__).with_name("inspection-fixture.py")
    fixture = json.loads(subprocess.check_output([sys.executable, str(build), directory]))
    source_bytes = {}

    def sources(names):
        result = []
        for name in names:
            p = Path(name)
            raw = p.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            key = str(len(source_bytes))
            source_bytes[key] = raw
            result.append(dict(sha256=sha, suffix=p.suffix, resource=dict(id=key, version=1,
                name=p.name, kind={".json": "code", ".pdf": "pdf", ".png": "image"}[p.suffix])))
        return result

    query = "对照竣工验收图纸和现场照片，把问题标在户型图上。"
    assert matches(query)
    source_set = sources(fixture["initial"])
    read = lambda ref: source_bytes[ref["id"]]
    selection = initial_selection(query)
    first = project(source_set, selection, read)
    assert first["spatial"]["planVersion"] == "R2" and first["spatial"]["planSha"] == fixture["approvedSha"]
    assert len(first["rows"]) == 8
    initial = next(row for row in first["rows"] if row["key"] == "Q1")
    assert sum(x["resource"]["kind"] == "image" for x in initial["evidence"]) == 1, "Duplicate bytes"
    assert initial["regionKey"] == "main-bath"
    selection = followup("把照片 P1 从主卫改到次卫", selection, first)
    selection = apply("select_finding", {"key": "Q1"}, selection, first)
    selection = followup("新增复验照片", selection, first)
    all_sources = source_set + sources(fixture["repair"])
    second = project(all_sources, selection, read)
    assert second["summary"].startswith("5 项待整改、2 项待复验、1 项证据不足")
    assert second["spatial"]["selectedKey"] == "Q1"
    assert second["rows"][0]["regionKey"] == "second-bath"
    assert second["rows"][0]["values"]["state"] == "待复验"
    assert first["rows"][0]["regionKey"] == "main-bath", "Previous projection retained"
    # Version switch uses the other same-name resource, not guessed file order.
    draft = project(all_sources, followup("切换到图纸版本 R1", selection, second), read)
    assert draft["spatial"]["planVersion"] == "R1" and draft["spatial"]["planSha"] != fixture["approvedSha"]
    assert draft["spatial"]["plan"]["name"] == second["spatial"]["plan"]["name"]
    assert draft["spatial"]["plan"]["id"] != second["spatial"]["plan"]["id"]
    # A transient read failure preserves photo/checklist rows. Scoped retry
    # must not read a JSON manifest again, even to reconstruct its unchanged rows.
    transient = lambda ref: b"malformed PDF" if ref["kind"] == "pdf" else read(ref)
    partial = project(all_sources, selection, transient)
    assert partial["status"] == "partial" and partial["rows"] == second["rows"]
    assert partial["spatial"]["retryAction"] == "retry_plan"
    calls = []
    def read_plan_only(ref):
        calls.append(ref["kind"])
        assert calls == ["pdf"]
        return read(ref)
    repaired = project(all_sources, apply("retry_plan", {}, selection, partial), read_plan_only)
    assert calls == ["pdf"] and repaired == second
    # Missing requested original must fail explicitly and cannot be silently ignored.
    try:
        project(all_sources[:-1], selection, read)
    except UserError as error:
        assert "原件未上传" in str(error)
    else:
        raise AssertionError("Missing original should have been rejected")
    print("inspection-check: validated two same-name plans, duplicate photo SHA, correction, two repairs, ambiguity and failure on missing source")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="yunyi-inspection-fixture-") as root:
        test_fixture(root)
