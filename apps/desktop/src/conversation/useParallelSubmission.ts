import type { ChatSendResult } from "../contracts/conversation";
import { readParallelChildren, saveParallelChildren, type ParallelChild, type SubmissionReceipt } from "../parallelSubmission";
import { useRef, useState } from "react";
import { call, errorText } from "../client";

export function useParallelSubmission(online: boolean, setNotice: (text: string) => void,
                               setInFlight: React.Dispatch<React.SetStateAction<number>>) {
  const [parallelChildren, setParallelChildren] = useState(readParallelChildren);
  const pendingParallel = useRef(parallelChildren);
  const parallelOperations = useRef(new Set<string>());

  function storeParallel(children: ParallelChild[]) {
    saveParallelChildren(children);
    pendingParallel.current = children;
    setParallelChildren(children);
  }
  function updateParallel(child: ParallelChild, record: SubmissionReceipt) {
    const state: ParallelChild["state"] = record.state === "pending" ? "checking" : record.state;
    const children = pendingParallel.current.map(item => item.key === child.key
      ? { ...item, state, question: record.id } : item);
    // Resolved, wholly successful groups should leave no extra interface.
    storeParallel(children.every(item => item.state === "registered") ? [] : children);
  }
  async function resolveParallel(child: ParallelChild) {
    const receipt = await call<SubmissionReceipt>("chat.submission_status", { submission_id: child.key });
    updateParallel(child, receipt);
  }
  async function checkParallel(child: ParallelChild) {
    if (!online || parallelOperations.current.has(child.key)) return;
    parallelOperations.current.add(child.key);
    try { await resolveParallel(child); }
    catch { setNotice("暂时查不到这条任务是否已登记，原文已保留。连接后可重新核对。"); }
    finally { parallelOperations.current.delete(child.key); }
  }
  async function sendParallel(child: ParallelChild) {
    if (parallelOperations.current.has(child.key)) return;
    parallelOperations.current.add(child.key);
    setInFlight(count => count + 1);
    try {
      updateParallel(child, {state:"pending"});
      const receipt = await call<ChatSendResult & {submission_pending?: boolean}>("chat.send", {
        text: child.text, submission_id: child.key,
        ...(child.workScene ? {work_scene_id:child.workScene} : {}),
      });
      if (receipt.id) updateParallel(child, {state:"registered", id:receipt.id});
      else await resolveParallel(child);
    } catch {
      // Both a transport error before delivery and a lost reply after durable
      // registration reach here. Only the core may disambiguate them.
      try { await resolveParallel(child); }
      catch { setNotice("暂时查不到这条任务是否已登记，原文已保留。连接后可重新核对。"); }
    } finally {
      parallelOperations.current.delete(child.key);
      setInFlight(count => count - 1);
    }
  }
  function submitParallel(text: string, hasContext: boolean, onSubmit: () => void, refresh: () => Promise<unknown>, workScene?:number) {
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!/^并行处理[：:]$/.test(lines[0] ?? "")) return false;
    const jobs = lines.slice(1).map(line => /^[-•]\s+(.+)$/.exec(line)?.[1]?.trim());
    if (jobs.length < 2 || jobs.length > 3 || jobs.some(job => !job) || new Set(jobs).size !== jobs.length) {
      setNotice("在「并行处理：」下一行起，用短横线逐条列出 2 到 3 个不同任务。");
      return true;
    }
    if (hasContext) {
      setNotice("并行任务请分别注明材料；先清除当前附件或引用再发送。");
      return true;
    }
    if (pendingParallel.current.length) {
      setNotice("请先在下方处理上一批并行任务的未确认提交。");
      return true;
    }
    let children: ParallelChild[];
    try {
      children = jobs.map(job => ({key:crypto.randomUUID(), text:job!, workScene, state:"checking"}));
      storeParallel(children);
    }
    catch {
      setNotice("无法保存并行提交的恢复信息。草稿保留，请缩短任务文字或逐条发送。");
      return true;
    }
    onSubmit();
    void Promise.allSettled(children.map(sendParallel))
      .then(() => refresh()).catch(error => setNotice(errorText(error)));
    return true;
  }

  function discardParallel(child: ParallelChild) {
    if (parallelOperations.current.has(child.key)) return;
    const remaining = pendingParallel.current.filter(item => item.key !== child.key);
    try { storeParallel(remaining.some(item => item.state !== "registered") ? remaining : []); }
    catch { setNotice("暂时无法清除这条恢复记录，任务原文仍保留。"); }
  }
  return { parallelChildren, submitParallel, checkParallel, sendParallel, discardParallel };
}
