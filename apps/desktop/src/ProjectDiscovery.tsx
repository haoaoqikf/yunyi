import { Button } from "./design-system/components/Button";
import { Input } from "./design-system/components/Input";
import { Icon } from "./design-system/icons/Icon";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Bell, ChevronDown, Compass, Pause, Play } from "lucide-react";
import { call, openExternal, type DiscoveryCandidate, type DiscoverySnapshot } from "./client";
import { ConversationSuggestions, STARTER_SUGGESTIONS } from "./ConversationSuggestions";

const examples = [
  { label: "持续关注一个变化", draft: "我想让你持续关注一个变化，请先和我确认观察对象、提醒条件和频率。" },
  ...STARTER_SUGGESTIONS,
];

export function ProjectDiscovery({ data, ambient, draftBlocked, busy, blockedBySurface, onChoose, run }: {
  data?: DiscoverySnapshot;
  ambient: boolean;
  draftBlocked: boolean;
  busy: boolean;
  blockedBySurface: boolean;
  onChoose: (text: string) => void;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<(DiscoveryCandidate & { task?: string; revision?: number }) | null>(null);
  const [version, setVersion] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [project, setProject] = useState("");
  const [repo, setRepo] = useState("");
  const [terms, setTerms] = useState("");
  const region = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();

  function close(refocus = true) {
    setOpen(false);
    setConfig(null);
    if (refocus) button.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!region.current?.contains(event.target as Node)) close(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && region.current?.contains(document.activeElement)) {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open, config]);

  useEffect(() => {
    if (blockedBySurface) {
      setOpen(false);
      setConfig(null);
    }
  }, [blockedBySurface]);

  const update = data?.update;
  const candidate = data?.candidate;
  function start(seed: DiscoveryCandidate | null) {
    setProject(seed?.project ?? "");
    setRepo(seed?.repo ?? "");
    setTerms("");
    setVersion("");
    setUrgent(false);
    setConfig(seed ?? { project: "", repo: "", name: "", source: null });
    setOpen(true);
  }
  return (
    <div className="discovery-shell" ref={region} onBlur={event => {
      if (event.relatedTarget && !region.current?.contains(event.relatedTarget as Node)) close(false);
    }}>
      {ambient && (update || candidate) && (
        <Button variant="quiet" className="discovery-glance" type="button" onClick={() => {
          if (update) { setConfig(null); setOpen(true); }
          else start(candidate!);
        }}>
          <Compass size={17} strokeWidth={1.5} aria-hidden="true" />
          <span><strong>{update ? `${update.repo.split("/")[1]} 有一项新进展` : `关注 ${candidate!.name} 的新进展`}</strong>
            <small>{update ? `${update.project} · ${update.tag}` : `为 ${candidate!.project} 查找相关发布`}</small></span>
          <ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
        </Button>
      )}
      <Button variant="quiet" className="discovery-toggle" ref={button} type="button" aria-expanded={open}
        aria-controls={open ? panelId : undefined} disabled={blockedBySurface}
        onClick={() => { if (open) close(); else setOpen(true); }}>
        <Compass size={15} strokeWidth={1.5} aria-hidden="true" />
        值得看看
        <ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" />
      </Button>
      {open && (
        <section className="discovery-popover" id={panelId} aria-label="值得看看" tabIndex={-1} ref={panel}>
          <header>
            <div><h2>{config ? "关注项目进展" : "值得看看"}</h2>
              <p>{config ? "云仪在本机后台每天查看一次公开发布。" : "项目的新进展，以及可以试试的事。"}</p></div>
            <Button variant="quiet" className="discovery-close" onClick={() => close()} aria-label="关闭值得看看"><Icon name="close" size="small" /></Button>
          </header>
          {config ? (
            <div className="discovery-config">
              <label>项目名称<Input value={project} maxLength={60} readOnly={Boolean(config.source || config.task)} onChange={e => setProject(e.target.value)} /></label>
              <label>GitHub 仓库<Input value={repo} placeholder="例如 thesysdev/openui" maxLength={120} readOnly={Boolean(config.source || config.task)} onChange={e => setRepo(e.target.value)} /></label>
              {!config.source && !config.task && <label>关注关键词<Input value={terms} placeholder="例如 流式，渲染，flowchart" maxLength={480} onChange={e => setTerms(e.target.value)} /></label>}
              <label>当前版本（选填）<Input value={version} placeholder="例如 1.2.1" maxLength={45} onChange={e => { setVersion(e.target.value); if (!e.target.value.trim()) setUrgent(false); }} /></label>
              <label className="discovery-check"><input type="checkbox" checked={urgent} disabled={!version.trim()} onChange={e => setUrgent(e.target.checked)} /><Bell size={14} strokeWidth={1.5} aria-hidden="true" />明确影响当前版本时通知我</label>
              {data?.blocked && <p>请先在对话中开启全局执行授权。这里不会自动开启。</p>}
              <div className="discovery-actions">
                <Button variant="quiet" onClick={() => setConfig(null)}>返回</Button>
                {data?.blocked ? <Button variant="quiet" disabled={draftBlocked || busy} onClick={() => {
                  close(false); onChoose("开启全局执行授权");
                }}>在对话中开启</Button> :
                  <Button data-purpose="commit"
                    disabled={busy || !project.trim() || !repo.trim() || (!config.source && !config.task && !terms.trim())}
                    onClick={() => void run(async () => {
                      if (config.task) {
                        await call("discovery.configure", {task: config.task, revision: config.revision, installed: version.trim(), urgent});
                      } else {
                        await call("discovery.follow", { project: project.trim(), repo: repo.trim(),
                          terms: config.source ? null : terms.split(/[、，,]/).map(t => t.trim()).filter(Boolean),
                          installed: version.trim(), urgent, source: config.source });
                      }
                      setConfig(null);
                    })}>{config.task ? "保存设置" : "开始关注"}</Button>}
              </div>
            </div>
          ) : (
            <>
              {update && <div className="discovery-insight">
                <div className="discovery-kicker">{update.project} · 官方发布</div>
                <h3>{update.title}</h3>
                <p>{update.evidence}</p>
                <div className="discovery-actions">
                  <Button variant="quiet" onClick={() => void openExternal(update.url)}>看官方说明 ↗</Button>
                  <Button variant="quiet" disabled={draftBlocked || busy} onClick={() => {
                    close(false);
                    onChoose(`帮我核对 ${update.repo} 的 ${update.tag} 对「${update.project}」的实际影响。发布说明：${update.url}`);
                  }}>对照本项目</Button>
                  <Button variant="quiet" disabled={busy} onClick={() => void run(() =>
                    call("discovery.dismiss", { task: update.task, tag: update.tag })
                  )}>略过</Button>
                </div>
              </div>}
              {!update && candidate && <Button variant="quiet" className="discovery-invitation" onClick={() => start(candidate)}>
                关注 {candidate.name} 的新进展 <span>↗</span>
              </Button>}
              <div className="discovery-group">
                <div className="discovery-kicker">项目关注</div>
                {(data?.watches ?? []).map(watch => <div className="discovery-watch" key={watch.task}>
                  <span><strong>{watch.project} · {watch.repo.split("/")[1]}</strong>
                    <small>{watch.state !== "启用" ? watch.state : data?.blocked ? "授权已撤回" : watch.last_run === "失败" ? "上次检查失败" : watch.baseline ? "每天检查" : "正在建立基线"}</small></span>
                  <Button variant="quiet" disabled={busy || data?.blocked || watch.state === "已停止"}
                    onClick={() => void run(() => call("background.action", { id: watch.task,
                      action: watch.state === "启用" ? "pause" : "resume", revision: watch.revision }))}>
                    {watch.state === "启用" ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                    {watch.state === "启用" ? "暂停" : "继续"}
                  </Button>
                  <Button variant="quiet" disabled={busy || data?.blocked} onClick={() => {
                    start({project: watch.project, repo: watch.repo, name: "", source: null});
                    setConfig({project: watch.project, repo: watch.repo, name: "", source: null, task: watch.task, revision: watch.revision});
                    setVersion(watch.installed);
                    setUrgent(Boolean(watch.urgent));
                  }}>设置</Button>
                  {watch.state !== "已停止" && <Button variant="quiet" disabled={busy}
                    onClick={() => void run(() => call("background.action", { id: watch.task, action: "stop", revision: watch.revision }))}>停止</Button>}
                </div>)}
                <Button variant="quiet" className="discovery-add" onClick={() => start(null)}><Icon name="add" size="small" />添加关注</Button>
              </div>
              <div className="discovery-group">
                <div className="discovery-kicker">可以试试</div>
                {draftBlocked ? <p>保留当前草稿。清空后可填入示例。</p>
                  : <ConversationSuggestions items={examples} label="能力示例" onChoose={text => {
                    close(false); onChoose(text);
                  }} />}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
