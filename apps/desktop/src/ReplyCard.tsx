import { lazy, Suspense, type ComponentType } from "react";
import { ListOrdered, Table2 } from "lucide-react";
import type { ReplyComponent } from "./client";
import { MotionCard } from "./MotionCard";
import { SortableTable } from "./Table";

const CurveCard = lazy(() => import("./CurveCard"));
const BarCard = lazy(() => import("./BarCard"));

function StepsCard({ part }: { part: Extract<ReplyComponent, { type: "steps" }> }) {
  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>
        <ListOrdered size={17} />
        {part.title}
      </h3>
      <ol className="steps">
        {part.items.map((item, i) => (
          <li key={i}>
            <details>
              <summary>
                <span>{String(i + 1).padStart(2, "0")}</span>
                {item.label}
              </summary>
              <p>{item.detail}</p>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ComparisonCard({
  part,
}: {
  part: Extract<ReplyComponent, { type: "comparison" }>;
}) {
  return (
    <section className="reply-card" aria-label={part.title}>
      <h3>
        <Table2 size={17} />
        {part.title}
      </h3>
      <SortableTable
        label={part.title}
        columns={part.columns}
        rows={part.rows}
      />
    </section>
  );
}

/**
 * 类型到视图的登记表，与核心的组件登记表一一对应。
 *
 * 新增一种组件要同时改协议、`client.ts` 的联合类型与这里；漏一处时
 * `apps/desktop/tests/replies.test.tsx` 的一致性用例会失败，而不是白屏。
 */
export const REPLY_VIEWS: {
  [Kind in ReplyComponent["type"]]: ComponentType<{
    part: Extract<ReplyComponent, { type: Kind }>;
  }>;
} = {
  steps: StepsCard,
  comparison: ComparisonCard,
  curve: CurveCard,
  bar: BarCard,
  linear_motion: MotionCard,
};

export function ReplyCard({ part }: { part: ReplyComponent }) {
  // 联合类型与登记表的键由上面的类型约束保证一一对应，这里只是按类型取视图。
  const View = REPLY_VIEWS[part.type] as ComponentType<{
    part: ReplyComponent;
  }>;
  return (
    <Suspense fallback={<p>正在加载图表…</p>}>
      <View part={part} />
    </Suspense>
  );
}
