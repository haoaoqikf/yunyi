import { Disclosure } from "./design-system/components/Disclosure";
import { useId, useState } from "react";
import { Button } from "./design-system/components/Button";
import "./csv-location.css";

type MapRow = { rowKey: string; label: string };
export type CsvGeography = {
  points: (MapRow & { latitude: number; longitude: number })[];
  unlocated: (MapRow & { reason: "missing" | "invalid" })[];
};

function plot(points: CsvGeography["points"]) {
  // Wrap the smallest continuous longitude interval, including the antimeridian.
  const longitudes = points.map(row => row.longitude).sort((a, b) => a - b);
  let start = longitudes[0], gap = 0;
  for (let i = 0; i < longitudes.length; i++) {
    const next = longitudes[i + 1] ?? longitudes[0] + 360;
    if (next - longitudes[i] > gap) {
      start = next;
      gap = next - longitudes[i];
    }
  }
  const locations = points.map(point => ({ ...point, east: ((point.longitude - start) % 360 + 360) % 360 }));
  const south = Math.min(...locations.map(row => row.latitude));
  const north = Math.max(...locations.map(row => row.latitude));
  const maxX = Math.max(...locations.map(row => row.east));
  const lngScale = Math.max(.05, Math.cos((north + south) * Math.PI / 360));
  const range = Math.max(0.01, maxX * lngScale, (north - south) * 2);
  const pins = new Map<string, { x: number; y: number; rows: CsvGeography["points"] }>();
  for (const row of locations) {
    const x = 50 + (row.east - maxX / 2) * lngScale / range * 76;
    const y = 50 - (row.latitude - (north + south) / 2) / range * 152;
    const key = String(Math.floor((x + 8) / 16)) + ":" + Math.floor((y + 9) / 18);
    const pin = pins.get(key);
    if (pin) pin.rows.push(row);
    else pins.set(key, { x, y, rows: [row] });
  }
  return [...pins];
}

export function CsvLocationMap({ value, selected, onSelect }: {
  value: CsvGeography; selected?: string; onSelect: (key: string) => void;
}) {
  const heading = useId();
  const [open, setOpen] = useState<string>();
  const pins = value.points.length ? plot(value.points) : [];
  const group = pins.find(([key]) => key === open)?.[1];
  const active = value.points.find(row => row.rowKey === selected);
  return <section className="csv-location" aria-labelledby={heading}>
    <header className="csv-location-heading">
      <div><h3 id={heading}>位置地图</h3>
        <p>经纬度位置示意 · 无底图 · 仅对应当前表格显示的行</p></div>
      {value.points.length > 0 && <span className="csv-location-count">已定位 {value.points.length} 条</span>}
    </header>
    {pins.length ? <div className="csv-location-map" role="group" aria-label="按经纬度查看记录">
      <span aria-hidden="true" className="csv-location-north">↑ 北</span>
      <span aria-hidden="true" className="csv-location-east">东 →</span>
      {pins.map(([key, pin]) => {
        const single = pin.rows.length === 1 ? pin.rows[0] : undefined;
        return <button type="button" key={key} className="csv-location-pin" data-pin={single ? "point" : "cluster"}
          aria-label={single ? `${single.label}，纬度 ${single.latitude}，经度 ${single.longitude}` : `${pin.rows.length} 个相邻位置`}
          aria-pressed={pin.rows.some(row => row.rowKey === selected) || open === key}
          style={{ left: pin.x + "%", top: pin.y + "%" }}
          onClick={() => {
            setOpen(single || open === key ? undefined : key);
            if (single) onSelect(single.rowKey);
          }}>{single ? <span className="csv-location-dot" aria-hidden="true" /> : pin.rows.length}</button>;
      })}
    </div> : <p>当前行中没有有效的经纬度。</p>}
    {group && <section className="csv-location-list" aria-label="相邻位置">
      <h4>相邻位置</h4>
      {group.rows.map(row => <Button key={row.rowKey} variant="quiet" aria-pressed={row.rowKey === selected}
        onClick={() => onSelect(row.rowKey)}>{row.label} · {row.latitude}, {row.longitude}</Button>)}
    </section>}
    {active && <p className="csv-location-selected" role="status">已选：{active.label} · {active.latitude}, {active.longitude}</p>}
    {value.unlocated.length > 0 && <Disclosure className="csv-location-list" label={<>未定位 · {value.unlocated.length} 条</>}>
      {value.unlocated.map(row => <Button key={row.rowKey} variant="quiet" aria-pressed={row.rowKey === selected}
        onClick={() => onSelect(row.rowKey)}>{row.label} · {row.reason === "missing" ? "缺少经纬度" : "经纬度无效"}</Button>)}
    </Disclosure>}
  </section>;
}
