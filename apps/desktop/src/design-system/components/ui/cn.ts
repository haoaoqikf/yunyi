/** The adapted registry sources compose only static, non-conflicting classes. */
export function cn(...parts: (string | false | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}
