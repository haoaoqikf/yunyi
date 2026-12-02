"""受限表达式的词法、语法与静态检查。

面板里的派生值与读数只允许这一种表达式：数值、状态引用、四则、幂、比较与
白名单函数。这里只负责把源文本编成抽象语法树并拦住不合法写法，求值在桌面
完成（明细见 `openspec/changes/add-interactive-panels/design.md` 的 D2）。

AST 形状（可 JSON 序列化）：

- 数字：`12`
- 引用：`["v", "years"]`
- 一元负号：`["neg", a]`
- 二元：`["+", a, b]`、`["-", …]`、`["*", …]`、`["/", …]`、`["^", …]`
- 比较：`["==", a, b]`、`["<", …]`、`["<=", …]`、`["!=", …]`、`[">", …]`、`[">=", …]`
- 函数：`["call", "max", [a, b]]`
"""

import re

MAX_LENGTH = 160
MAX_NODES = 64
MAX_DEPTH = 12
MAX_LITERAL = 2**53 - 1

FUNCTIONS = {
    "min": (2, 2),
    "max": (2, 2),
    "abs": (1, 1),
    "round": (1, 2),
    "floor": (1, 1),
    "ceil": (1, 1),
    "sqrt": (1, 1),
    "clamp": (3, 3),
    "if": (3, 3),
}

COMPARE = ("==", "!=", "<", "<=", ">", ">=")

_TOKEN = re.compile(
    r"(?P<space>\s+)"
    r"|(?P<number>\d+(?:\.\d+)?|\.\d+)"
    r"|(?P<ident>[a-z][a-z0-9_]*)"
    r"|(?P<op>==|!=|<=|>=|[-+*/^(),<>])"
)


class ExpressionError(ValueError):
    """表达式不成立。调用方据此丢弃所属节点或派生值。"""


def _tokens(text):
    found, position = [], 0
    while position < len(text):
        match = _TOKEN.match(text, position)
        if match is None:
            raise ExpressionError(f"不认识的字符：{text[position]}")
        position = match.end()
        kind = match.lastgroup
        if kind == "space":
            continue
        found.append((kind, match.group()))
    return found


class _Parser:
    def __init__(self, tokens):
        self.tokens = tokens
        self.at = 0
        self.nodes = 0
        self.depth = 0

    def peek(self):
        return self.tokens[self.at] if self.at < len(self.tokens) else (None, None)

    def take(self, value=None):
        token = self.peek()
        if token[0] is None or (value is not None and token[1] != value):
            raise ExpressionError("表达式不完整")
        self.at += 1
        return token

    def grow(self):
        self.nodes += 1
        if self.nodes > MAX_NODES:
            raise ExpressionError("表达式过长")

    def nested(self, value):
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise ExpressionError("表达式嵌套过深")
        result = value()
        self.depth -= 1
        return result

    def parse(self):
        tree = self.expression()
        if self.at != len(self.tokens):
            raise ExpressionError("表达式多余内容")
        return tree

    def expression(self):
        left = self.term()
        while self.peek()[1] in ("+", "-"):
            op = self.take()[1]
            self.grow()
            left = [op, left, self.term()]
        return left

    def term(self):
        left = self.unary()
        while self.peek()[1] in ("*", "/"):
            op = self.take()[1]
            self.grow()
            left = [op, left, self.unary()]
        return left

    def unary(self):
        if self.peek()[1] == "-":
            self.take()
            self.grow()
            return self.nested(lambda: ["neg", self.unary()])
        if self.peek()[1] == "+":
            self.take()
            return self.unary()
        return self.power()

    def power(self):
        left = self.atom()
        if self.peek()[1] == "^":
            self.take()
            self.grow()
            return self.nested(lambda: ["^", left, self.unary()])
        return left

    def atom(self):
        kind, value = self.peek()
        if kind == "number":
            self.take()
            self.grow()
            number = float(value) if "." in value else int(value)
            if abs(number) > MAX_LITERAL:
                raise ExpressionError("数值超出安全范围")
            return number
        if kind == "ident":
            self.take()
            if self.peek()[1] != "(":
                self.grow()
                return ["v", value]
            return self.call(value)
        if value == "(":
            self.take()
            inner = self.nested(self.expression)
            self.take(")")
            return inner
        raise ExpressionError("表达式缺少操作数")

    def call(self, name):
        if name not in FUNCTIONS:
            raise ExpressionError(f"不支持的函数：{name}")
        low, high = FUNCTIONS[name]
        self.take("(")
        args = []
        if self.peek()[1] != ")":
            args.append(self.argument())
            while self.peek()[1] == ",":
                self.take()
                args.append(self.argument())
        self.take(")")
        if not low <= len(args) <= high:
            raise ExpressionError(f"{name} 的参数个数不对")
        self.grow()
        return ["call", name, args]

    def argument(self):
        """函数参数里允许一次比较；比较不参与四则优先级。"""
        left = self.expression()
        if self.peek()[1] in COMPARE:
            op = self.take()[1]
            self.grow()
            return [op, left, self.expression()]
        return left


def parse(text):
    """把源文本编成 AST；任何不合法写法抛 `ExpressionError`。"""
    if not isinstance(text, str) or not text.strip():
        raise ExpressionError("表达式为空")
    if len(text) > MAX_LENGTH:
        raise ExpressionError("表达式过长")
    return _Parser(_tokens(text)).parse()


def _names(tree):
    if not isinstance(tree, list):
        return []
    if tree[0] == "v":
        return [tree[1]]
    if tree[0] == "call":
        found = []
        for item in tree[2]:
            found.extend(_names(item))
        return found
    found = []
    for item in tree[1:]:
        found.extend(_names(item))
    return found


def names(tree):
    """表达式引用到的状态与派生值名字，按首次出现顺序去重。"""
    return list(dict.fromkeys(_names(tree)))


def check(tree):
    """对已经存在的 AST 做一次结构检查（fixture 与外部输入用）。"""
    if isinstance(tree, bool) or not isinstance(tree, (list, int, float)):
        raise ExpressionError("不是合法的表达式节点")
    if not isinstance(tree, list):
        return
    if len(tree) < 2 or not isinstance(tree[0], str):
        raise ExpressionError("表达式节点形状不对")
    head = tree[0]
    if head == "v":
        if len(tree) != 2 or not isinstance(tree[1], str):
            raise ExpressionError("引用形状不对")
        return
    if head == "neg":
        if len(tree) != 2:
            raise ExpressionError("一元运算形状不对")
        check(tree[1])
        return
    if head == "call":
        if len(tree) != 3 or not isinstance(tree[2], list):
            raise ExpressionError("函数调用形状不对")
        low, high = FUNCTIONS.get(tree[1], (0, -1))
        if not low <= len(tree[2]) <= high:
            raise ExpressionError("函数名或参数个数不对")
        for item in tree[2]:
            check(item)
        return
    if head not in ("+", "-", "*", "/", "^", *COMPARE):
        raise ExpressionError("未知运算")
    if len(tree) != 3:
        raise ExpressionError("二元运算形状不对")
    check(tree[1])
    check(tree[2])
