import { useId, useState } from "react";
import type { ResourceReference } from "./client";
import { Button } from "./design-system/components/Button";
import "./spatial-evidence.css";

type Region = { id: string; label: string; x: number; y: number; width: number; height: number };
export type SpatialEvidenceProjection = {
  plan: ResourceReference;
  planVersion: string;
  planSha: string;
  regions: Region[];
  title?: string;
  planError?: string;
  labelField: string;
  statusField?: string;
  selectedKey?: string | null;
  selectedRegion?: string | null;
};
type Finding = { key: string; values: Record<string, string | number>; regionKey?: string | null };

export function SpatialEvidence({ spatial, rows, onSelect, onSelectRegion, onOpenPlan, onRetryPlan, retryLabel }: {
  spatial: SpatialEvidenceProjection;
  rows: Finding[];
  onSelect: (key: string) => void;
  onSelectRegion?: (key: string) => void;
  onOpenPlan?: () => void;
  onRetryPlan?: () => void;
  retryLabel?: string;
}) {
  const labelId = useId();
  const selected = rows.find(row => row.key === spatial.selectedKey);
  const [manualRoom, setManualRoom] = useState<string | null>(null);
  const regionKey = manualRoom ?? selected?.regionKey ?? spatial.selectedRegion ?? null;
  const regionLabel = spatial.regions.find(room => room.id === regionKey)?.label;
  const visible = regionKey ? rows.filter(row => row.regionKey === regionKey) : rows;
  return <section className="spatial-evidence" aria-labelledby={labelId}>
    <header>
      <div>
        <h3 id={labelId}>{spatial.title ?? "证据位置图"}</h3>
        <p>版本 {spatial.planVersion} · {spatial.planSha.slice(0, 8)}</p>
      </div>
      {onOpenPlan && <Button variant="quiet" onClick={onOpenPlan}>打开原件</Button>}
    </header>
    {spatial.planError && <p role="status">{spatial.planError} {onRetryPlan &&
      <Button variant="quiet" onClick={onRetryPlan}>{retryLabel ?? "重试读取原件"}</Button>}</p>}
    <div className="spatial-evidence-map" role="group" aria-label="按区域查看记录">
      {spatial.regions.map(room => {
        const problems = rows.filter(row => row.regionKey === room.id);
        return <button key={room.id} type="button"
          aria-label={room.label + "，" + problems.length + " 条记录"}
          aria-pressed={room.id === regionKey}
          style={{ left: room.x + "%", top: room.y + "%", width: room.width + "%", height: room.height + "%" }}
          onClick={() => {
            setManualRoom(room.id);
            if (problems.length === 1) onSelect(problems[0].key);
            else onSelectRegion?.(room.id);
          }}>
          <span>{room.label}</span>
          <small aria-hidden="true">{problems.length}</small>
        </button>;
      })}
    </div>
    <div className="spatial-evidence-list">
      <div>
        <h4>{regionLabel ?? "所有记录"}</h4>
        {regionKey && <Button variant="quiet" onClick={() => setManualRoom("")}>查看全部</Button>}
      </div>
      {!visible.length && <p>该区域没有已定位的记录。</p>}
      {visible.length > 0 && <ul>
        {visible.map(row => <li key={row.key}>
          <button type="button" aria-current={selected?.key === row.key || undefined}
            onClick={() => onSelect(row.key)}>
            <span>{row.values[spatial.labelField] ?? row.key}</span>{spatial.statusField && <small>{row.values[spatial.statusField]}</small>}
          </button>
        </li>)}
      </ul>}
    </div>
  </section>;
}
