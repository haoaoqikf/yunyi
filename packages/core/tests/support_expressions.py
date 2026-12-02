"""仅测试用的表达式参考求值器。

生产代码里 Python 不参与求值（桌面按 AST 求值）。这里实现同一份语义，用来
把 `packages/protocol/fixtures/expressions.json` 的期望值钉死，防止两端漂移。
"""

import math

COMPARE = ("==", "!=", "<", "<=", ">", ">=")


def _number(value):
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)) and math.isfinite(value):
        return float(value)
    return None


def _call(name, args):
    if name in ("min", "max"):
        left, right = args
        if left is None or right is None:
            return None
        return min(left, right) if name == "min" else max(left, right)
    if name == "abs":
        return None if args[0] is None else abs(args[0])
    if name == "floor":
        return None if args[0] is None else float(math.floor(args[0]))
    if name == "ceil":
        return None if args[0] is None else float(math.ceil(args[0]))
    if name == "sqrt":
        if args[0] is None or args[0] < 0:
            return None
        return math.sqrt(args[0])
    if name == "round":
        value = args[0]
        digits = int(args[1]) if len(args) > 1 and args[1] is not None else 0
        if value is None:
            return None
        factor = 10.0**digits
        scaled = value * factor
        rounded = (
            math.floor(scaled + 0.5) if scaled >= 0 else -math.floor(-scaled + 0.5)
        )
        return rounded / factor
    if name == "clamp":
        value, low, high = args
        if value is None or low is None or high is None or low > high:
            return None
        return min(max(value, low), high)
    if name == "if":
        condition, yes, no = args
        if condition is None:
            return None
        return yes if condition else no
    raise ValueError(name)


def evaluate(tree, values):
    if isinstance(tree, bool):
        return tree
    if isinstance(tree, (int, float)):
        return float(tree)
    if not isinstance(tree, list) or not tree:
        raise ValueError("表达式节点形状不对")
    head = tree[0]
    if head == "v":
        return _number(values.get(tree[1]))
    if head == "neg":
        value = evaluate(tree[1], values)
        return None if value is None else -value
    if head == "call":
        return _call(tree[1], [evaluate(item, values) for item in tree[2]])
    left = evaluate(tree[1], values)
    right = evaluate(tree[2], values)
    if left is None or right is None:
        return None
    if head in COMPARE:
        return {
            "==": left == right,
            "!=": left != right,
            "<": left < right,
            "<=": left <= right,
            ">": left > right,
            ">=": left >= right,
        }[head]
    if head == "+":
        return left + right
    if head == "-":
        return left - right
    if head == "*":
        return left * right
    if head == "/":
        return None if right == 0 else left / right
    if head == "^":
        try:
            power = math.pow(left, right)
        except (ValueError, OverflowError):
            return None
        return power if math.isfinite(power) else None
    raise ValueError(head)
