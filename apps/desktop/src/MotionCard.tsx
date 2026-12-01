import { useId, useState } from "react";
import { Car, MoveHorizontal } from "lucide-react";
import type { LinearMotion } from "./client";

const factors = [0.5, 1, 2];
const number = (value: number) => String(Number(value.toPrecision(6)));
// 只清除相加项尺度内的舍入残差；不能用固定小数位抹掉真实的微小运动。
function sum(left: number, right: number) {
  const result = left + right;
  return Math.abs(result) <= 2 * Number.EPSILON * (Math.abs(left) + Math.abs(right))
    ? 0 : result;
}
const displacement = (v: number, a: number, t: number) => sum(v, a * t / 2) * t;

function trackBounds(v: number, a: number, duration: number) {
  // 所有倍率共用空间标尺。掉头时最远点位于区间内部。
  const positions = [0];
  for (const factor of factors) {
    const acceleration = a * factor;
    positions.push(displacement(v, acceleration, duration));
    if (acceleration !== 0) {
      const turn = -v / acceleration;
      if (turn > 0 && turn < duration) positions.push(displacement(v, acceleration, turn));
    }
  }
  const min = Math.min(...positions);
  const max = Math.max(...positions);
  return min === max ? [-1, 1] : [min, max];
}

export function MotionCard({ part }: { part: LinearMotion }) {
  const [t, setTime] = useState(0);
  const [draft, setDraft] = useState("0");
  const [factor, setFactor] = useState(1);
  const hint = useId();
  const validTime = (value: string) => value.trim() !== "" && Number.isFinite(Number(value))
    && Number(value) >= 0 && Number(value) <= part.duration;
  const invalid = !validTime(draft);
  const chooseTime = (value: number) => { setTime(value); setDraft(String(value)); };
  const v = part.initial_velocity;
  const a = part.acceleration * factor;
  const x = displacement(v, a, t);
  const [min, max] = trackBounds(v, part.acceleration, part.duration);
  const left = ((x - min) / (max - min)) * 100;

  return (
    <section className="reply-card motion-card" aria-label={part.title}>
      <h3><MoveHorizontal size={17} />{part.title}</h3>
      <div className="motion-stage">
        <div className="motion-caption">
          <span>初速度 {number(v)} m/s</span><span>向右为正 →</span>
        </div>
        <div className="motion-track">
          <span role="img" aria-label={`小车位于 ${number(x)} 米`}
            className="motion-car" style={{ left: left + "%" }}>
            <Car size={34} strokeWidth={2} />
          </span>
        </div>
        <div className="motion-scale"><span>{number(min)} m</span><span>{number(max)} m</span></div>
      </div>
      <div className="motion-controls">
        <label>
          <span>观察时间　<strong>{number(t)} s</strong></span>
          <input type="range" min={0} max={part.duration} step="any" value={t} aria-label="观察时间"
            aria-valuetext={`${number(t)} 秒`}
            onChange={event => chooseTime(event.currentTarget.valueAsNumber)} />
        </label>
        <label>观察时间（秒）
          <input type="number" min={0} max={part.duration} step="any" value={draft}
            aria-invalid={invalid} aria-describedby={invalid ? hint : undefined}
            onChange={event => {
              const value = event.currentTarget.value;
              setDraft(value);
              if (validTime(value)) setTime(Number(value));
            }}
            onBlur={() => { if (invalid) chooseTime(t); }} />
          {invalid && <span id={hint}>请输入 0 至 {number(part.duration)} 秒</span>}
        </label>
        <label>加速度倍率
          <select value={factor} onChange={event => setFactor(Number(event.currentTarget.value))}>
            {factors.map(value => <option key={value} value={value}>
              {value}×（{number(part.acceleration * value)} m/s²）
            </option>)}
          </select>
        </label>
      </div>
      <output className="motion-readout" aria-label="运动读数">
        <span>位移 <strong>{number(x)} m</strong></span>{" "}
        <span>速度 <strong>{number(sum(v, a * t))} m/s</strong></span>
      </output>
    </section>
  );
}
