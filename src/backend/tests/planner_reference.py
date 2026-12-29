"""Compare closed synthetic snapshots. Add --full-history for pinned Git writers."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
from collections import Counter
from copy import deepcopy
from pathlib import Path

import pytest
from reference_env import BACKEND, command, isolated
from reference_json import assert_json


def evidence(root):
    result = {}
    for path in (root / "cases").rglob("*"):
        if path.is_dir():
            result[str(path)] = None
        else:
            raw = path.read_bytes()
            result[str(path)] = [raw[60:64].hex(), hashlib.sha256(raw).hexdigest()]
    return result


def rust(batch):
    run = subprocess.run(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            "--",
            "--exact",
            "planner::tests::synthetic_batch",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
        env=dict(os.environ, LUMEN_SYNTHETIC_PLAN_CASES=str(batch)),
        stdout=subprocess.PIPE,
        text=True,
        check=True,
        timeout=300,
    )
    (line,) = [s for s in run.stdout.splitlines() if s.startswith("LUMEN_PLANS=")]
    return json.loads(line.removeprefix("LUMEN_PLANS="))


def controls(actual, expected, seed):
    def reject(label, changed, path):
        with pytest.raises(AssertionError, match="^" + re.escape(path + ":")):
            assert_json(changed, expected[label])

    changed = deepcopy(actual["empty"])
    changed["operations"][0]["statement"] += 1
    reject("empty", changed, "$.operations[0].statement")
    changed = deepcopy(actual["empty"])
    ops = changed["operations"]
    ops[0], ops[1] = ops[1], ops[0]
    reject("empty", changed, "$.operations[0].statement")
    changed = deepcopy(actual["empty"])
    ops = changed["operations"]
    assert ops.count(seed) == 1
    ops.append(seed)
    reject("empty", changed, f"$.operations[{len(ops) - 1}]")
    changed = deepcopy(actual["populated"])
    changed["changes"][0][1] = "Savings"
    reject("populated", changed, "$.changes[0][1]")
    changed = deepcopy(actual["populated"])
    changed["operations"][1]["version"] = 2
    reject("populated", changed, "$.operations[1].version")


def run(root, full):
    args = ["--full-history"] if full else []
    report = json.loads(
        subprocess.check_output(
            command("planner_cases.py", *args), cwd=root, env=isolated(root / "home"), timeout=240
        )
    )
    expected = report["cases"]
    batch = root / "batch.json"
    batch.write_text(
        json.dumps(
            [
                [str(root / "cases" / name / "rust.db"), "data" in plan]
                for name, plan in expected.items()
            ]
        )
    )
    before = evidence(root)
    for _ in range(2):
        actual = dict(zip(expected, rust(batch), strict=True))
        assert_json(evidence(root), before)
        for label in expected:
            assert_json(actual[label], expected[label], f"$[{label}]")
        controls(actual, expected, report["seed"])
    print(
        "Catalog outcomes",
        Counter(
            plan["disposition"] for name, plan in expected.items() if not name.startswith("policy-")
        ),
    )
    print("Policy refusals", sum(name.startswith("policy-") for name in expected))
    print(
        "Cash data",
        Counter(
            "rejected" if plan["data"] == "Malformed" else "accepted"
            for plan in expected.values()
            if "data" in plan
        ),
    )
    print(
        f"Matched {len(expected)} cases twice, including 5 negative controls and unchanged files."
    )


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("The comparison requires assertions")
    parser = argparse.ArgumentParser()
    parser.add_argument("--full-history", action="store_true")
    with tempfile.TemporaryDirectory() as tmp:
        run(Path(tmp).resolve(), parser.parse_args().full_history)
