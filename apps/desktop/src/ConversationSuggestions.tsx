import { Button } from "./design-system/components/Button";
import type { ChatMessage, TimelineData } from "./client";

interface Suggestion {
  label: string;
  draft: string;
}

export const STARTER_SUGGESTIONS: Suggestion[] = [
  { label: "查看电脑状态", draft: "帮我查看这台电脑的状态，重点看当前内存占用。" },
  { label: "设个定时任务", draft: "每周五下午 6 点提醒我整理本周工作。" },
  { label: "生成可操作的网页", draft: "帮我生成一个可操作的网页，先和我确认用途和要提供的操作。" },
];

const MEMORY = /内存|\bram\b/i;
const LOCAL = /电脑|本机|计算机|系统|当前|此刻|现在/;
const INSPECT = /查看|检查|看看|查一下|占用|使用率|状态|配置|用了多少|还剩/;
const MANAGE = /提醒|监测|监控|持续|每隔|每分钟|阈值|后台|建立|停止|恢复|暂停|调整|修改|设置/;

function isMemoryQuery(question: string) {
  return INSPECT.test(question) && !MANAGE.test(question)
    && ((MEMORY.test(question) && (LOCAL.test(question) || /占用|使用率/.test(question)))
      || /(?:这台|本机|我的)电脑.{0,10}(?:状态|配置|运行状况)/.test(question));
}

export function contextualSuggestions(data: TimelineData, reply?: ChatMessage): Suggestion[] {
  if (!reply || reply.role !== "云仪" || reply.status !== "完成"
      || reply.detail.error || reply.resources?.length) return [];
  if (reply.detail.observation && reply.detail.background_task) {
    const watch = (data.background ?? []).find(({ id }) => id === reply.detail.background_task);
    if (!watch || watch.state === "已停止") return [];
    const target = targetName(watch);
    return [
      { label: "查看这项观察", draft: `帮我查看${target}的状态和最近记录。` },
      ...(watch.state === "启用" && !watch.blocked ? [
        { label: "暂停这项观察", draft: `请暂停${target}。` },
      ] : []),
    ];
  }
  if (!reply.reply_to) return [];
  const question = data.messages.find((message) => message.id === reply.reply_to);
  if (!question || question.role !== "用户" || !isMemoryQuery(question.body)) return [];

  const monitoring = (data.background ?? []).find((task) => {
    if (task.state === "已停止" || task.state === "停止") return false;
    if (task.id === "memory-watch" || MEMORY.test(task.name)) return true;
    const source = data.messages.find((message) => message.id === task.source);
    return source?.role === "用户" && MEMORY.test(source.body) && MANAGE.test(source.body);
  });
  if (!monitoring) return [{
    label: "内存异常时提醒我",
    draft: "帮我观察这台电脑的物理内存占用：每分钟采样一次，连续 3 次超过 85% 提醒我，降到 80% 后记为恢复；只观察，不结束进程。",
  }];
  const task = targetName(monitoring);
  return [
    { label: "查看内存观察记录", draft: `帮我查看${task}的状态和最近记录。` },
    monitoring.blocked
      ? { label: "查看观察权限", draft: `帮我说明${task}为什么被阻止，以及如何恢复。` }
      : { label: "调整内存提醒阈值", draft: `我想调整${task}的提醒阈值。请先告诉我当前设置，再问我改成多少。` },
  ];
}

function targetName(task: { id: string; name: string }) {
  return `后台观察「${task.name}」（任务编号 ${task.id}）`;
}

export function ConversationSuggestions({
  items, label, onChoose,
}: {
  items: Suggestion[];
  label: string;
  onChoose: (draft: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="conversation-suggestions" role="group" aria-label={label}>
      {items.map(({ label, draft }) => (
        <Button key={label} variant="quiet" onClick={() => onChoose(draft)}>
          {label}
        </Button>
      ))}
    </div>
  );
}
