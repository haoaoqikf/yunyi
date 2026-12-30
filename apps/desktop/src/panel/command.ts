import type { ChatMessage } from "../contracts/conversation";
import type { PanelFocus } from "../contracts/panel";
import { panelKey } from "./expand";
import { preparePanelChange } from "./runtime";

const command = /^(?:请?把|请)?\s*(?:(当前[^的，。\n]{0,12}面板|「[^」\n]{1,120}」)的\s*)?(?:「([^」\n]{1,80})」|([^\s，。！？?「」]{1,80}?))\s*(?:调整为|调到|调成|改到|改成|改为|设为)\s*[+-]?(?:[0-9]{1,12}(?:\.[0-9]{1,8})?|\.[0-9]{1,8})\s*[%％\u4e00-\u9fff]{0,8}[。！!]?$/u;

export function panelCommand(text: string, messages: ChatMessage[], focus: PanelFocus | null) {
  const match = command.exec(text);
  if (!match) return null;
  const title = match[1]?.startsWith("「") ? match[1].slice(1, -1) : undefined;
  const label = match[2] ?? match[3];
  const candidates = messages.flatMap(msg => msg.role === "云仪" ? (msg.detail.components ?? []).flatMap((panel, block) =>
    panel.state.some(x => x.kind === "number") ? [{ message: msg.id, block, panel }] : []) : []);
  let targets = title ? candidates.filter(x => x.panel.title === title) : focus
    ? candidates.filter(x => x.message === focus.message && x.panel.title === focus.title &&
      (focus.block === undefined || x.block === focus.block))
    : match[1]?.startsWith("当前") ? candidates.filter(x => x.message === Math.max(0, ...candidates.map(x => x.message))) : candidates;
  const newest = candidates.reduce((id, x) => Math.max(id, x.message), 0);
  const byLabel = (x: typeof candidates[number]) => x.panel.state.filter(field => field.kind === "number" &&
    (field.label === label || ((title !== undefined || focus?.message === x.message || x.message === newest) &&
      field.label.replace(/(?:数量|数值|参数)$/u, "") === label)));
  targets = targets.filter(x => byLabel(x).length > 0);
  const target = targets[0], field = target ? byLabel(target) : [];
  // Do not route everyday "把...改成 30" requests to a panel without an actual matching control.
  if (!target && !match[1] && !focus) return null;
  if (targets.length !== 1 || field.length !== 1) return { error: "没找到唯一的参数。请先操作目标面板，或说出「面板标题」和参数名。" };
  const name = field[0].name;
  const key = panelKey(target.message, target.panel.title, target.block);
  const pending = preparePanelChange(key, name);
  if (!pending) return { error: "请先回到原面板，再调整这个参数。" };
  return { target: { message: target.message, block: target.block, title: target.panel.title, name, revision: pending.revision },
    apply: pending.apply };
}
