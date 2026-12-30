import { Disclosure } from "../design-system/components/Disclosure";
import { Button } from "../design-system/components/Button";
import type { useParallelSubmission } from "./useParallelSubmission";

export function ParallelNotice({ parallel, online }: {
  parallel: ReturnType<typeof useParallelSubmission>;
  online: boolean;
}) {
  const { parallelChildren, checkParallel, sendParallel, discardParallel } = parallel;
  return <>
    {parallelChildren.some(child => child.state !== "registered") && <section className="chat-notice parallel-submission-notice" aria-label="并行提交状态">
      <ul>{parallelChildren.map(child => <li key={child.key}>
        {child.text.length > 96 ? <Disclosure label={child.text.slice(0, 96) + "…"}><p>{child.text}</p></Disclosure>
          : <span>{child.text}</span>}
        <small role="status">{child.state === "registered" ? " · 已登记" : child.state === "missing" ? " · 未登记" : " · 待核对"}</small>
        {child.state === "checking" && <Button variant="quiet" type="button" disabled={!online}
          onClick={() => void checkParallel(child)}>核对登记</Button>}
        {child.state === "missing" && <>
          <Button variant="quiet" type="button" disabled={!online} onClick={() => void sendParallel(child)}>仅重试这条</Button>
          <Button variant="quiet" type="button" onClick={() => discardParallel(child)}>放弃重试</Button>
        </>}
      </li>)}</ul>
    </section>}
  </>;
}
