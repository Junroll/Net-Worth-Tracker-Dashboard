"""The JSON oracle must distinguish changes that Python container equality hides."""

import math

import pytest
from reference_json import assert_json


def test_json_number_equivalence_and_object_order():
    assert_json(
        {"b": [2.0, 3, 10**400], "a": {"ok": False, "note": None}},
        {"a": {"note": None, "ok": False}, "b": [2, 3.0, 10**400]},
    )


@pytest.mark.parametrize(
    ("actual", "expected", "diagnostic"),
    [
        (0, False, "expected boolean false, actual number 0"),
        (False, 0, "expected number 0, actual boolean false"),
        (1.0, True, "expected boolean true, actual number 1.0"),
        (True, 1, "expected number 1, actual boolean true"),
        ("", None, 'expected null, actual string ""'),
        ("null", None, 'expected null, actual string "null"'),
        ("null", "", 'expected string "", actual string "null"'),
        (
            2**53 + 1,
            float(2**53),
            "expected number 9007199254740992.0, actual number 9007199254740993",
        ),
    ],
)
def test_nested_scalar_mismatch(actual, expected, diagnostic):
    with pytest.raises(AssertionError) as error:
        assert_json({"rows": [{"value": actual}]}, {"rows": [{"value": expected}]})
    assert str(error.value) == f"$.rows[0].value: {diagnostic}"


@pytest.mark.parametrize(
    ("actual", "expected", "diagnostic"),
    [
        ({}, {"due": None}, "$.due: expected null, actual missing"),
        ({"due": None}, {}, "$.due: expected missing, actual null"),
        ([2, 1], [1, 2], "$[0]: expected number 1, actual number 2"),
        ([1], [1, None], "$[1]: expected null, actual missing"),
        ([1, False], [1], "$[1]: expected missing, actual boolean false"),
        (
            {"2026-01-29": 514},
            {"2026-01-29": 513.99},
            '$["2026-01-29"]: expected number 513.99, actual number 514',
        ),
    ],
)
def test_structure_and_total_mismatch(actual, expected, diagnostic):
    with pytest.raises(AssertionError) as error:
        assert_json(actual, expected)
    assert str(error.value) == diagnostic


@pytest.mark.parametrize("number", [math.nan, math.inf, -math.inf])
def test_nonfinite_even_in_identical_arrays(number):
    values = [number]
    with pytest.raises(AssertionError, match=r"^\$\[0\]: expected number .*non-finite number"):
        assert_json(values, values)
