export type TextRole = "title" | "subtitle" | "body" | "metric" | "caption" | "source" | "headline" | "key_number";
export type TextTone = "neutral" | "muted" | "accent" | "positive" | "negative" | "warning" | "caution" | "adverse";
export type TextStyle = {
  role?: TextRole;
  tone?: TextTone;
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "2xl";
  emphasis?: "subtle" | "normal" | "medium" | "strong";
};

export function textStyleAttributes(style?: Omit<TextStyle, "tone"> & {tone?: TextStyle["tone"] | "body" | "strong"}) {
  const role = style?.role === "headline" ? "title" : style?.role === "key_number" ? "metric" : style?.role;
  const tone = style?.tone === "caution" ? "warning" : style?.tone === "adverse" ? "negative"
    : style?.tone === "body" || style?.tone === "strong" ? undefined : style?.tone;
  return {
    "data-text-role": role,
    "data-ink-tone": tone,
    "data-text-size": style?.size,
    "data-text-emphasis": style?.emphasis ?? (style?.tone === "strong" ? "medium" : undefined),
  };
}
