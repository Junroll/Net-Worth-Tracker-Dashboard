"""Keep unsafe results out of the supported reference. Unexpected failures stay red."""

import json

import pytest
from reference_env import replay
from reference_json import assert_json


def test_independent_ledgers(tmp_path):
    results = []
    for name in ("first", "second"):
        child = replay(tmp_path / name, "supported")
        assert child.returncode == 0, child.stderr
        results.append(json.loads(child.stdout))
    first, second = results
    assert set(first.pop("identities")).isdisjoint(second.pop("identities"))
    assert_json(second, first)


@pytest.mark.parametrize(("probe", "step"), [("bad_import", 3), ("bad_cache", 4)])
def test_replay_rejects_numeric_ok(tmp_path, probe, step):
    child = replay(tmp_path, probe)
    assert child.returncode == 1, child.stderr
    assert child.stderr.splitlines()[-1] == (
        f"AssertionError: step {step} /api/dashboard/rates $.ok: "
        "expected boolean true, actual number 1"
    ), child.stderr


@pytest.mark.parametrize(
    "name",
    [
        "delete",
        "annotation",
        "payment",
        "orphan",
        "graph",
        "milestone",
        "split",
        "reparent",
        "retry",
        "settings",
    ],
)
def test_writer_risk(tmp_path, name):
    child = replay(tmp_path, name)
    if child.returncode == 42:
        pytest.xfail(child.stdout.strip())
    assert child.returncode == 0, child.stderr


@pytest.mark.parametrize(
    ("mode", "lab", "currency"), [("delayed", True, "CAD"), ("offline", False, "cad")]
)
def test_source_sidecar(tmp_path, mode, lab, currency):
    from reference_bench import sample

    sample(tmp_path, mode, lab, days=5, symbols=1, currency=currency)
