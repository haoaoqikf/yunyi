import type { AcpExecutor, AcpStatus } from "./contracts/provider";
import { useCallback, useEffect, useRef, useState } from "react";
import { call, errorText } from "./client";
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
  const readRevision = useRef(0);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const refresh = useCallback(async () => {
    if (!enabled || busy.current) return;
    const revision = ++readRevision.current;
    setStatusUnavailable(false);
    setNotice("");
    try {
      const data = await call<AcpStatus>("acp.status");
      if (revision !== readRevision.current) return;
      if (!data?.agents) throw Error("未收到执行器状态，请重试。");
      setStatus(data);
    } catch (error) {
      if (revision !== readRevision.current) return;
      setStatusUnavailable(true);
      setNotice(errorText(error));
    }
  }, [enabled]);
  useEffect(() => {
    void refresh();
    return () => { readRevision.current++; };
  }, [refresh]);
  async function act(method: "acp.default" | "acp.install" | "acp.probe", executor: AcpExecutor, login?: boolean) {
    if (!enabled || busy.current) return;
    busy.current = true;
    readRevision.current++;
    setPending(login ? "请完成执行器的登录流程…" : method === "acp.install" ? "正在安装执行器…" : "正在检查或保存…");
    setNotice("");
    try {
      const data = await call<AcpStatus>(method,{executor,...(login === undefined ? {} : {login})});
      setStatus(data);
      if (method === "acp.default") setNotice(`默认执行器已改为 ${labels[executor]}。`);
      const state = data.agents.find(agent => agent.id === executor)?.state;
      if (method === "acp.install" && state !== "missing")
        setNotice(state === "login_required" ? `${labels[executor]} 已安装，登录后即可继续。` : `${labels[executor]} 已安装并通过连接检查。`);
      if (method === "acp.probe" && state)
        setNotice(`${labels[executor]}：${states[state]}。`);
    } catch (error) {
      // Installation can succeed while its first connection check fails.
      // Read the actual inventory rather than leaving the install button stale.
      if (method === "acp.install" || method === "acp.probe") {
        try {
          const data = await call<AcpStatus>("acp.status");
          if (data?.agents) setStatus(data);
        } catch { /* preserve the actionable error from the original call */ }
      }
      setNotice(errorText(error));
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }
  return {status, statusUnavailable, refresh, notice, pending, act};
}

export function AcpButtons({controller, executor, disabled = false}: {
  controller: ReturnType<typeof useAcpStatus>; executor: AcpExecutor; disabled?: boolean;
}) {
  const {status, statusUnavailable, refresh, pending, act} = controller;
  const entry = status?.agents.find(agent=>agent.id === executor);
  if (!entry) return statusUnavailable
    ? <Button type="button" variant="quiet" disabled={disabled || Boolean(pending)}
        onClick={() => void refresh()}>重新读取执行器状态</Button>
    : null;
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
