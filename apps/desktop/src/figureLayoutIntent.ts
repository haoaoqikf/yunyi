// This guard avoids asking the core about ordinary prose. The core matches
// the complete request and validates chart identities; the guard never edits.
const actions = /(?:挪到|移到|放到|移至|挪至|放至|全宽|放宽|放大|宽(?:一点|一些|点)|收窄|缩小|窄(?:一点|一些|点)|和正文同宽|恢复默认宽度)/u;
const compound = /然后|顺便|同时|并且|重新|再画|生成|导出|保存|搜索|计算|[；;，,\n]/u;
export function possibleFigureLayout(text: string, titles: string[]) {
  const value = text.trim().replace(/[。！？!?]+$/u,"");
  if (["恢复图表布局","重置图表布局","还原图表布局"].includes(value)) return true;
  if (value.length > 160 || compound.test(value) || !actions.test(value)
    || /网页|原文|预览|左栏|右栏|左边|右边|工作台/u.test(value)) return false;
  return /这张图|当前图|这幅图/u.test(value) || titles.some(title => {
    const label = title.split(/[（(：:]/u,1)[0]?.replace(/图表?$/u,"").trim();
    return Boolean(label && label.length >= 2 && value.includes(label));
  });
}
