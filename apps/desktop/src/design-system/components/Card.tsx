import type { ComponentPropsWithRef } from "react";
import { Card as OpenUICard } from "@openuidev/react-ui/Card";
import "@openuidev/react-ui/styles/card.css";

type Props = Omit<ComponentPropsWithRef<typeof OpenUICard>, "variant" | "width">;
export function Card({ className, ...props }: Props) {
  return <OpenUICard {...props} width="full" variant="card" role="region"
    className={["ds-card", className].filter(Boolean).join(" ")} />;
}
