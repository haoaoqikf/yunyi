import { lazy, Suspense, type ComponentType } from "react";
import { ListOrdered, Table2 } from "lucide-react";
import type { ReplyComponent } from "./client";
import { SortableTable } from "./Table";

const CurveCard = lazy(() => import("./CurveCard"));
const BarCard = lazy(() => import("./BarCard"));
// 面板带着图表运行时，独立成块，不拖慢首屏。
const PanelCard = lazy(() =>
  import("./Panel").then((module) => ({ default: module.PanelCard })),
);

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
    messageId?: number;
    streaming?: boolean;
  }>;
} = {
  steps: StepsCard,
  comparison: ComparisonCard,
  curve: CurveCard,
  bar: BarCard,
  panel: PanelCard as ComponentType<{
    part: Extract<ReplyComponent, { type: "panel" }>;
    messageId?: number;
  }>,
};

export function ReplyCard({
  part,
  messageId,
  streaming,
}: {
  part: ReplyComponent;
  messageId?: number;
  streaming?: boolean;
}) {
  // 联合类型与登记表的键由上面的类型约束保证一一对应，这里只是按类型取视图。
  const View = REPLY_VIEWS[part.type] as ComponentType<{
    part: ReplyComponent;
    messageId?: number;
    streaming?: boolean;
  }> | undefined;
  // 旧客户端或未知类型不渲染，避免历史里的新组件让界面白屏。
  if (!View) return null;
  return (
    <Suspense fallback={<p>正在加载图表…</p>}>
      <View part={part} messageId={messageId} streaming={streaming} />
    </Suspense>
  );
}
