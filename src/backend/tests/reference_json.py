"""Exact comparison for values decoded by json.loads, shared only by tests."""

import json
import math
from itertools import zip_longest

_MISSING = object()
_KINDS = {
    type(None): "null",
    bool: "boolean",
    int: "number",
    float: "number",
    str: "string",
    list: "array",
    dict: "object",
}


def _describe(value):
    if value is _MISSING:
        return "missing"
    kind = _KINDS.get(type(value))
    if kind == "null":
        return "null"
    if kind is None:
        return f"invalid {type(value).__name__} {value!r}"
    if kind == "object":
        return f"object with keys {list(value)!r}"
    if kind == "array":
        return f"array of length {len(value)}"
    return f"{kind} {json.dumps(value)}"


def assert_json(actual, expected, path="$"):
    """Compare JSON types before values. Never use Python equality on whole containers."""
    kind = _KINDS.get(type(expected))
    if kind is None or kind != _KINDS.get(type(actual)):
        raise AssertionError(f"{path}: expected {_describe(expected)}, actual {_describe(actual)}")

    if kind == "object":
        for key in dict.fromkeys([*expected, *actual]):
            if not isinstance(key, str):
                raise AssertionError(f"{path}: invalid JSON object key {key!r}")
            suffix = f".{key}" if key.isidentifier() else f"[{json.dumps(key)}]"
            assert_json(actual.get(key, _MISSING), expected.get(key, _MISSING), path + suffix)
    elif kind == "array":
        for index, (got, want) in enumerate(zip_longest(actual, expected, fillvalue=_MISSING)):
            assert_json(got, want, f"{path}[{index}]")
    else:
        # Keep integers exact, including beyond the binary64 range.
        nonfinite = any(type(v) is float and not math.isfinite(v) for v in (actual, expected))
        if nonfinite or actual != expected:
            reason = " (non-finite number)" if nonfinite else ""
            raise AssertionError(
                f"{path}: expected {_describe(expected)}, actual {_describe(actual)}{reason}"
            )
