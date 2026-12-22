import { Lightbulb, TrendingUp, TrendingDown, ChartNoAxesColumn, Globe, Building2, Factory, Cpu,
  ShieldCheck, Settings, FileText, Clock, Calendar, Target, Layers, BookOpen, Users, Wallet,
  Calculator, Search, Link, Check, TriangleAlert, Info, Image, Sparkles, ArrowRight, Minus } from "lucide-react";

const glyphs = {
  idea: Lightbulb, "trend-up": TrendingUp, "trend-down": TrendingDown, chart: ChartNoAxesColumn,
  globe: Globe, building: Building2, factory: Factory, chip: Cpu, shield: ShieldCheck, settings: Settings,
  file: FileText, clock: Clock, calendar: Calendar, target: Target, layers: Layers, book: BookOpen,
  users: Users, wallet: Wallet, calculator: Calculator, search: Search, link: Link, check: Check,
  warning: TriangleAlert, info: Info, image: Image, sparkles: Sparkles, "arrow-right": ArrowRight, minus: Minus,
};
const sizes = {xs:12, sm:16, md:20, lg:28, xl:40};
export type ContentIconName = keyof typeof glyphs;

export function ContentIcon({name, label, size = "md", tone = "neutral"}: {
  name: ContentIconName;
  label?: string;
  size?: keyof typeof sizes;
  tone?: "neutral" | "muted" | "accent" | "positive" | "negative" | "warning";
}) {
  const Glyph = glyphs[name];
  if (!Glyph) return null;
  return <span className="panel-content-icon" data-icon-name={name} data-icon-tone={tone}
    role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}>
    <Glyph size={sizes[size] ?? sizes.md} strokeWidth={1.5} aria-hidden="true" focusable="false" />
  </span>;
}
