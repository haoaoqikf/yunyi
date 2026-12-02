/** 面板表达式求值：核心编好的 AST，桌面按同一份语义求值。 */

export type Scope = Record<string, number | boolean | null | undefined>;

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function compare(op: string, left: number, right: number): boolean {
  switch (op) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    default:
      return left >= right;
  }
}

function call(name: string, args: (number | boolean | null)[]): number | boolean | null {
  if (name === "if") {
    const [condition, yes, no] = args;
    if (condition === null || condition === undefined) return null;
    return condition ? yes : no;
  }
  const values = args.map(number);
  if (values.some((value) => value === null)) return null;
  const [first, second, third] = values as number[];
  switch (name) {
    case "min":
      return Math.min(first, second);
    case "max":
      return Math.max(first, second);
    case "abs":
      return Math.abs(first);
    case "floor":
      return Math.floor(first);
    case "ceil":
      return Math.ceil(first);
    case "sqrt":
      return first < 0 ? null : Math.sqrt(first);
    case "clamp":
      return first < second ? second : first > third ? third : first;
    case "round": {
      const digits = second ?? 0;
      const factor = 10 ** Math.max(0, Math.min(6, Math.trunc(digits)));
      const scaled = first * factor;
      const rounded =
        scaled >= 0 ? Math.floor(scaled + 0.5) : -Math.floor(-scaled + 0.5);
      const result = rounded / factor;
      return Object.is(result, -0) ? 0 : result;
    }
    default:
      return null;
  }
}

/** 求值失败、缺项或超出预算时返回 null，界面显示「—」。 */
export function evaluate(
  tree: unknown,
  scope: Scope,
  budget: { steps: number } = { steps: 2000 },
): number | boolean | null {
  if (budget.steps-- <= 0) return null;
  if (typeof tree === "number") return Number.isFinite(tree) ? tree : null;
  if (typeof tree === "boolean") return tree;
  if (!Array.isArray(tree) || tree.length < 2) return null;
  const head = tree[0];
  if (typeof head !== "string") return null;
  if (head === "v") {
    const value = scope[String(tree[1])];
    if (typeof value === "boolean") return value ? 1 : 0;
    return number(value);
  }
  if (head === "neg") {
    const value = number(evaluate(tree[1], scope, budget));
    return value === null ? null : -value;
  }
  if (head === "call") {
    const name = String(tree[1]);
    const args = Array.isArray(tree[2]) ? tree[2] : [];
    return call(
      name,
      args.map((item: unknown) => evaluate(item, scope, budget)),
    );
  }
  const left = number(evaluate(tree[1], scope, budget));
  const right = number(evaluate(tree[2], scope, budget));
  if (left === null || right === null) return null;
  switch (head) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return right === 0 ? null : left / right;
    case "^": {
      const power = Math.pow(left, right);
      return Number.isFinite(power) ? power : null;
    }
    case "==":
    case "!=":
    case "<":
    case "<=":
    case ">":
    case ">=":
      return compare(head, left, right);
    default:
      return null;
  }
}
