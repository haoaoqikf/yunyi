import { contentCommand } from "./contentNavigation";

// This guard avoids asking the core about ordinary prose. The core matches
// the complete request and validates chart identities; the guard never edits.
const actions = /(?:聚焦|突出|重点看|挪到|移到|放到|移至|挪至|放至|全宽|放宽|放大|宽(?:一点|一些|点)|收窄|缩小|窄(?:一点|一些|点)|和正文同宽|恢复默认宽度)/u;
const inlineExpand = /^(?:请(?:帮我)?|帮我|麻烦)?\s*(?:展开\s*(?:这张图(?:表|解)?|当前图|这幅图)|(?:把|将)\s*(?:这张图(?:表|解)?|当前图|这幅图)\s*展开)$/u;
const inlineWidth = /^(?:请(?:帮我)?|帮我|麻烦)?\s*(?:(?:把|将)\s*图(?:表|解)?\s*(?:放大|放宽)|(?:放大|放宽)\s*图(?:表|解)?)(?:一点|一些)?$/u;
const compound = /然后|顺便|同时|并且|重新|再画|生成|导出|保存|搜索|计算|[；;，,\n]/u;
export function possibleFigureLayout(text: string, titles: string[]) {
  const value = text.trim().replace(/[。！？!?]+$/u,"");
  if (inlineExpand.test(value) || inlineWidth.test(value)) return titles.length > 0;
  if (["恢复图表布局","重置图表布局","还原图表布局"].includes(value)) return true;
  if (value.length > 160 || compound.test(value) || !actions.test(value)
    || /网页|原文|预览|左栏|右栏|左边|右边|工作台/u.test(value)) return false;
  return /这张图|当前图|这幅图/u.test(value) || titles.some(title => {
    const label = title.split(/[（(：:]/u,1)[0]?.replace(/图表?$/u,"").trim();
    return Boolean(label && label.length >= 2 && value.includes(label));
  });
}

// Only compose two supported read-only actions. Unknown or mixed commands
// stay in the normal conversation path. Open the material beside the answer.
export function figureAndSource(text: string, titles: string[]) {
  const match = text.trim().match(/^([^，,；;\n]{1,160}?)(?:[，,；;]\s*(?:然后|接着|同时|顺便|并且|并|再)?\s*|(?:然后|接着|同时|顺便|并且|并再|并|再)\s*)(打开|查看|展示|调出|右边打开|旁边打开)(.+)$/u);
  if (!match || !possibleFigureLayout(match[1], titles)) return;
  const figure = match[1].trim();
  if (!/^(?:请|帮我|麻烦)?\s*(?:放大|放宽|缩小|收窄)/u.test(figure)
      && !/(?:全宽|放宽|放大|宽(?:一点|一些|点)|收窄|缩小|窄(?:一点|一些|点)|和正文同宽|恢复默认宽度)(?:一点|一些)?$/u.test(figure)) return;
  const material = match[2] + match[3];
  if (/[，,；;\n]|(?:然后|接着|再|同时|顺便|并且)(?:下载|导出|发送|打开|创建|画图|重算)/u.test(material)) return;
  const open = contentCommand(material) ?? (/^(?:打开|查看)(?:这份|刚才的|那份)?财报[。！!]?$/u.test(material)
    ? contentCommand("打开原文") : null);
  if (open && open.placement !== "switch") return {figure, open};
}
