import {Button} from "./design-system/components/Button";
import {useState} from "react";
import type {Surface} from "./client";
import type {SurfaceBodyProps} from "./SurfaceHost";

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

export function runNumber(surface: Surface) {
  return surface.run ?? Number(surface.id.replace(/^run:/, ""));
}

export function toolLabel(name: string) {
  return TOOL_LABELS[name] ?? "处理请求";
}

// Standalone run surfaces cover waits without a streaming answer (e.g. a confirmation).
// The detailed, persisted steps are only shown in WorkspaceExecution.
export function RunSurface({surface, act, children}: SurfaceBodyProps) {
  const [stopping, setStopping] = useState(false);
  const state = surface.payload.state;
  if (surface.phase === "settled") return <>{children}</>;
  const label = state === "等待授权" ? "等待你的确认"
    : surface.payload.step ? toolLabel(surface.payload.step) + "…" : "正在处理…";
  return <div className="task-status">
    <div className="reply-progress">
      <span role="status">{label}</span>
      {surface.actions.some(action => action.id === "stop") &&
        <Button variant="quiet" disabled={stopping} onClick={() => {
          setStopping(true);
          void act("stop").finally(() => setStopping(false));
        }}>{stopping ? "正在停止…" : "停止"}</Button>}
    </div>
    {children}
  </div>;
}
