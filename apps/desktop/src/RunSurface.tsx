import { Button } from "./design-system/components/Button";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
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
  save_background_task: "登记后台任务",
  manage_background_task: "调整后台任务",
  write_background_script: "编写后台脚本",
  show_tasks: "查看当前任务",
  show_file: "显示文件",
  request_confirmation: "请求确认",
  move_to_trash: "移入回收站",
  request_workspace_for_task: "请求配置工作目录",
};

type Step = { seq: number; title: string; state: string };

export function runNumber(surface: Surface) {
  return surface.run ?? Number(surface.id.replace(/^run:/, ""));
}

function toolLabel(name: string) {
  return TOOL_LABELS[name] ?? "执行工具";
}

export function RunSurface({ surface, act, children }: SurfaceBodyProps) {
  const { state = "", step } = surface.payload;
  const [expandedPhase, setExpandedPhase] = useState<Surface["phase"]>();
  const expanded = expandedPhase === surface.phase;
  const historyId = useId();
  const [steps, setSteps] = useState<Step[]>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [stopping, setStopping] = useState(false);
  const run = runNumber(surface);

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

  const Chevron = expanded ? ChevronDown : ChevronRight;
  const canStop = surface.actions.some((action) => action.id === "stop");

  return (
    <section className="surface-run" data-completed={state === "完成" && !expanded} aria-label="任务执行">
      <div className="run-heading">
        <Button
          variant="quiet" className="run-toggle"
          type="button"
          aria-expanded={expanded}
          aria-controls={historyId}
          onClick={() => setExpandedPhase(expanded ? undefined : surface.phase)}
        >
          <Chevron size={16} aria-hidden="true" />
          <strong>{STATES[state] ?? state}</strong>
          <small>{expanded ? "收起过程" : "查看过程"}</small>
        </Button>
        {canStop && (
          <Button
            variant="quiet"
            disabled={stopping}
            onClick={() => {
              setStopping(true);
              void act("stop").finally(() => setStopping(false));
            }}
          >
            {stopping ? "正在停止…" : "停止"}
          </Button>
        )}
      </div>
      {state === "执行中" && step && <p className="run-detail">最近一步 · {toolLabel(step)}</p>}
      {children}
      <div id={historyId} hidden={!expanded}>
        {expanded && (
          failure ? (
            <p className="run-detail" role="alert">
              {failure} <Button variant="quiet" onClick={() => setRetry(retry + 1)}>重试</Button>
            </p>
          ) : steps?.length ? (
            <ul className="run-steps">
              {steps.map((item) => (
                <li key={item.seq}>
                  <span>{toolLabel(item.title)}</span>
                  <small>{STATES[item.state] ?? item.state}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="run-detail">{steps ? "暂无工具步骤" : "正在加载过程…"}</p>
          )
        )}
      </div>
    </section>
  );
}
