import { useEffect, useRef, useState } from "react";
import { call, errorText, type AcpExecutor, type AcpStatus } from "./client";
import { Button } from "./design-system/components/Button";

const labels: Record<AcpExecutor, string> = {claude:"Claude Code",codex:"Codex"};
const states = {missing:"未安装适配器",available:"可连接",connected:"已连接，登录状态待任务确认",
  authenticated:"已登录",login_required:"需要登录"};

export function executorLabel(id: AcpExecutor | "") { return id ? labels[id] : ""; }

export function useAcpStatus(enabled: boolean) {
  const [status, setStatus] = useState<AcpStatus>();
  const [pending, setPending] = useState<string>();
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void call<AcpStatus>("acp.status").then(data=>{
      if (current && data?.agents) setStatus(data);
    }).catch(error=>{ if (current) setNotice(errorText(error)); });
    return () => { current = false; };
  }, [enabled]);
  async function act(method: string, executor: AcpExecutor, login?: boolean) {
    if (!enabled || busy.current) return;
    busy.current = true;
    setPending(login ? "请完成执行器的登录流程…" : method === "acp.install" ? "正在安装执行器…" : "正在检查或保存…");
    setNotice("");
    try {
      const data = await call<AcpStatus>(method,{executor,...(login === undefined ? {} : {login})});
      setStatus(data);
      if (method === "acp.default") setNotice(`默认执行器已改为 ${labels[executor]}。`);
      if (method === "acp.install") setNotice("安装和首次连接检查已结束。");
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }
  return {status, notice, pending, act};
}

export function AcpButtons({controller, executor, disabled = false}: {
  controller: ReturnType<typeof useAcpStatus>; executor: AcpExecutor; disabled?: boolean;
}) {
  const {status, pending, act} = controller;
  const entry = status?.agents.find(agent=>agent.id === executor);
  if (!entry) return null;
  return <div className="acp-controls">
    <span>{states[entry.state]}</span>
    {entry.state === "missing" ?
      <Button type="button" variant="quiet" disabled={disabled || Boolean(pending)}
        onClick={()=>void act("acp.install",executor)}>安装并连接 {entry.label}</Button>
      : <>
        <Button type="button" variant="quiet" disabled={disabled || Boolean(pending)}
          onClick={()=>void act("acp.probe",executor,false)}>检查 {entry.label} 连接</Button>
        {entry.state === "login_required" &&
          <Button type="button" variant="quiet" disabled={disabled || Boolean(pending)}
            onClick={()=>void act("acp.probe",executor,true)}>登录 {entry.label}</Button>}
      </>}
  </div>;
}
