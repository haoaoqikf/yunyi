// The core owns parsing and target validation. This gate only avoids an RPC
// for regular chat; anything unclaimed still goes through the ordinary Agent.
const switchColor = /(?:改为|改成|换成|换为|调整为|设为|用)\s*(?:#[\da-f]{6}|(?:深蓝|浅蓝|青绿|蓝|橙|青|紫|灰|冷|暖|红|绿|粉|黄)(?:色(?:系|调)?|调)?)\s*(?:[，,]\s*(?:其他|其余|其它)(?:保持原样|不变|别动|不要改))?[。！!]?\s*$/iu;
export function possibleChartStyle(text:string) {
  return text.length <= 110 && !/然后|顺便|同时|并且|重新|再画|生成|导出|保存|搜索|分析|提高|降低|计算|移动|https?:|[；;\n]/u.test(text)
    && switchColor.test(text);
}
