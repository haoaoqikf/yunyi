import { type ReactNode } from "react";
import { FileWarning, RotateCw } from "lucide-react";
import { Button } from "../design-system/components/Button";

export function Failure({ text, onRetry, retryLabel = "重试", alternative }: { text: string; onRetry: () => void; retryLabel?: string; alternative?: ReactNode }) {
  return (
    <div className="resource-failure" role="status">
      <FileWarning size={22} aria-hidden="true" />
      <p>{text}</p>
      <Button onClick={onRetry}>
        <RotateCw size={14} aria-hidden="true" />
        {retryLabel}
      </Button>
      {alternative}
    </div>
  );
}

export function Loading({ text }: { text: string }) {
  return <p className="resource-loading" role="status">{text}</p>;
}
