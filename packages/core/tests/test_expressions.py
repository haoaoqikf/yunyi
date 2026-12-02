"""受限表达式：语法、静态检查与共享 fixture 的语义。"""

import json
import math
from pathlib import Path

import pytest
from support_expressions import evaluate

from yunyi_core import expressions

CASES = json.loads(
    (
        Path(__file__).parents[2] / "protocol/fixtures/expressions.json"
    ).read_text(encoding="utf-8")
)["cases"]


def test_precedence_and_associativity():
    assert expressions.parse("1 + 2 * 3") == ["+", 1, ["*", 2, 3]]
    assert expressions.parse("2 ^ 3 ^ 2") == ["^", 2, ["^", 3, 2]]
    assert expressions.parse("-2 ^ 2") == ["neg", ["^", 2, 2]]
    assert expressions.parse("(1 + 2) * 3") == ["*", ["+", 1, 2], 3]


def test_comparison_only_inside_calls():
    tree = expressions.parse("if(a >= 1, a, 0)")
    assert tree[0] == "call" and tree[2][0][0] == ">="
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("1 < 2")


def test_function_arity_and_whitelist():
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("min(1)")
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("clamp(1, 2)")
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("sin(1)")


def test_rejects_unsupported_syntax():
    for text in ("a.b", "A + 1", "x = 1", "'a'", "[1]", "1 +", "", "   "):
        with pytest.raises(expressions.ExpressionError):
            expressions.parse(text)


def test_limits():
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("1" * 200)
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("(" * 13 + "1" + ")" * 13)
    with pytest.raises(expressions.ExpressionError):
        expressions.parse("1" + "+1" * 70)


def test_names_preserve_first_occurrence():
    tree = expressions.parse("monthly * months + monthly + r")
    assert expressions.names(tree) == ["monthly", "months", "r"]


def test_fixture_ast_and_values():
    for case in CASES:
        tree = expressions.parse(case["expr"])
        assert tree == case["ast"], case["expr"]
        expected = case["expected"]
        actual = evaluate(tree, case["bindings"])
        if expected is None:
            assert actual is None, case["expr"]
        else:
            assert actual is not None and math.isclose(
                actual, expected, rel_tol=1e-12, abs_tol=1e-12
            ), case["expr"]


def test_check_rejects_malformed_trees():
    for tree in ([], ["?"], ["v"], ["call", "max"], ["v", 3], ["+", 1], [1, 2], True):
        with pytest.raises(expressions.ExpressionError):
            expressions.check(tree)
