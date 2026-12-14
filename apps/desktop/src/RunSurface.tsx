import { MotionChevron } from "./design-system/SurfaceMotion";
import { Button } from "./design-system/components/Button";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { call, errorText, type Surface } from "./client";
import type { SurfaceBodyProps } from "./SurfaceHost";

const STATES: Record<string, string> = {
  等待授权: "等待你的确认",
  完成: "已完成",
  失败: "执行失败",
};

const TOOL_LABELS: Record<string, string> = {
  search_web: "搜索网页",
  web_fetch: "读取网页",
  read_file: "读取文件",
  write_file: "写入文件",
  edit_file: "编辑文件",
  list_directory: "查看目录",
  shell: "运行命令",
  start_command: "运行命令",
  read_command_output: "读取命令输出",
  glob_files: "查找文件",
  grep_files: "搜索文件内容",
  powershell: "运行 PowerShell 命令",
  search_history: "搜索对话历史",
  read_history: "读取历史消息",
  list_items: "查看关注事项",
  item_status: "查看事项状态",
  configure_background_task: "创建后台任务",
  manage_background_task: "调整后台任务",
  show_tasks: "查看当前任务",
  list_background_tasks: "查看后台任务",
  create_web_artifact: "生成网页",
  deliver_visual: "准备图形",
  download_file: "下载文件",
  export_resource: "保存文件",
  show_file: "显示文件",
  request_confirmation: "请求确认",
  move_to_trash: "移入回收站",
  request_workspace_for_task: "请求配置工作目录",
};

type Step = { seq: number; title: string; state: string; summary?: string };

export function runNumber(surface: Surface) {
  return surface.run ?? Number(surface.id.replace(/^run:/, ""));
}

export function toolLabel(name: string) {
  return TOOL_LABELS[name] ?? "处理请求";
}

export function RunSurface({ surface, act, hideInlineRunStop, children }: SurfaceBodyProps) {
  const { state = "", step, step_count } = surface.payload;
  const [expandedPhase, setExpandedPhase] = useState<Surface["phase"]>();
  const expanded = expandedPhase === surface.phase;
  const historyId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const readingAnchor = useRef<{ owner: HTMLElement; top: number; previous: string } | undefined>(undefined);
  const [steps, setSteps] = useState<Step[]>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [stopping, setStopping] = useState(false);
  const run = runNumber(surface);

  function rememberTrigger() {
    const button = trigger.current;
    const owner = button?.closest(".thread");
    if (!button || !(owner instanceof HTMLElement) || readingAnchor.current) return;
    const top = button.getBoundingClientRect().top;
    const view = owner.getBoundingClientRect();
    if (top < view.top || top >= view.bottom) return;
    readingAnchor.current = { owner, top, previous: owner.style.overflowAnchor };
    owner.style.overflowAnchor = "none";
  }

  useLayoutEffect(() => {
    const saved = readingAnchor.current;
    if (!saved) return;
    const keepPosition = () => {
      const button = trigger.current;
      if (button?.isConnected && saved.owner.contains(button))
        saved.owner.scrollTop += button.getBoundingClientRect().top - saved.top;
    };
    const release = () => {
      saved.owner.style.overflowAnchor = saved.previous;
      if (readingAnchor.current === saved) readingAnchor.current = undefined;
    };
    keepPosition();
    const frame = requestAnimationFrame(() => {
      keepPosition();
      release();
    });
    return () => { cancelAnimationFrame(frame); release(); };
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    call<{ steps: Step[] }>("agent.steps", { run }).then(
      ({ steps }) => {
        if (active) {
          setSteps(steps);
          setFailure("");
        }
      },
      (error) => {
        if (active) setFailure(errorText(error));
      },
    );
    return () => { active = false; };
  }, [expanded, run, surface.revision, retry]);

  const completed = state === "完成" && surface.phase === "settled";
  const canStop = !hideInlineRunStop && surface.actions.some((action) => action.id === "stop");
  const currentStep = state === "执行中" && step ? TOOL_LABELS[step] : undefined;
  const count = step_count ?? steps?.length;

  return (
    <section className="surface-run" data-completed={completed}
      data-error={state === "失败" || undefined} aria-label="任务执行"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded || event.defaultPrevented) return;
        if (!(event.target instanceof HTMLElement) || !event.target.closest(".run-heading, .run-history")) return;
        event.stopPropagation();
        rememberTrigger();
        setExpandedPhase(undefined);
        trigger.current?.focus({ preventScroll: true });
      }}>
      <div className="run-heading">
        <Button ref={trigger} variant="quiet" className="run-toggle" aria-label="执行过程"
          aria-expanded={expanded}
          aria-controls={historyId}
          onClick={() => {
            rememberTrigger();
            setExpandedPhase(expanded ? undefined : surface.phase);
          }}
        >
          执行过程
          {!!count && <span className="run-count">{count} 步</span>}
          <MotionChevron expanded={expanded}><ChevronRight size={13} /></MotionChevron>
        </Button>
        {!completed && state && <span role="status" className="run-status">
          {STATES[state] ?? state}{currentStep && <span className="run-current"> · {currentStep}</span>}
        </span>}
        {canStop && (
          <Button variant="quiet" disabled={stopping}
            onClick={() => {
              setStopping(true);
              void act("stop").finally(() => setStopping(false));
            }}>
            {stopping ? "正在停止…" : "停止"}
          </Button>
        )}
      </div>
      {children}
      <div id={historyId} className="run-history" hidden={!expanded}>
        {expanded && (
          failure ? (
            <p className="run-detail" role="alert">
              {failure} <Button variant="quiet" onClick={() => setRetry(retry + 1)}>重试</Button>
            </p>
          ) : steps?.length ? (
            <ol className="run-steps" role="list">
              {steps.map((item, index) => (
                <li key={item.seq}>
                  <span className="run-step-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <div className="run-step-title">
                      <span>{toolLabel(item.title)}</span>
                      {item.state !== "完成" && <small>{STATES[item.state] ?? item.state}</small>}
                    </div>
                    {item.summary && <p className="run-step-summary">{item.summary}</p>}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="run-detail" role="status">{steps ? "暂无工具步骤" : "正在加载过程…"}</p>
          )
        )}
      </div>
    </section>
  );
}
