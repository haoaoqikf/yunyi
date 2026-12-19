/** Closed navigation vocabulary. Arbitrary model text cannot route the shell. */
export function workspaceIntent(input: string) {
  const text = input.trim().replace(/[。！？!?]+$/, "");
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|显示|回看)(?:连续对话|对话记录|聊天记录)$/.test(text))
    return { kind: "transcript" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|显示|看看)(?:近期|最近|新的)?(?:发现|值得看看)$/.test(text))
    return { kind: "discoveries" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|进入)(?:云仪)?(?:设置|偏好设置)$/.test(text))
    return { kind: "settings" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:回到刚才|返回刚才|回到之前的内容)$/.test(text))
    return {kind:"back"} as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:返回对话|回到对话|切回对话|收起(?:当前)?(?:内容|界面|预览|工作台)?)$|^(?:先)?(?:闲聊|聊聊)$/.test(text))
    return { kind: "conversation" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:继续工作|继续(?:当前|之前的)?分析|(?:回到|接着看)(?:上次|刚才|之前)(?:的|那份|那个|那项)?(?:分析|报表|工作台))$/.test(text))
    return { kind: "work" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:继续查看|(?:看(?:看|一下)?|查看|打开)(?:这份|那份|刚才的)?(?:原文|原始文档|原始文件))$/.test(text))
    return { kind: "source" } as const;
  return null;
}

/** Only unambiguous viewer commands use the no-model route. */
export function tableIntent(input: string) {
  const text = input.trim().replace(/[。！!]+$/, "");
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|显示)(?:(?:这|那)(?:个|张|份)|当前|刚才的)?(?:表格|工作簿|CSV|Excel)$/i.test(text))
    return { name: "" };
  const named = /^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|显示)\s*[「“"]?([^「」“”"\\/:*?<>|\n]+\.(?:csv|xlsx))[」”"]?$/i.exec(text);
  return named ? { name: named[1].trim() } : null;
}

export function tableMonthIntent(input: string) {
  const match = /^(?:只看|仅看|筛选|保留)(?:表里)?(?:最近|近)([一二两三四五六七八九十]|1[0-2]|[1-9])个?月[。！!]?\s*$/.exec(input.trim());
  if (!match) return /^(?:清除筛选|查看全部|显示全部)[。！!]?\s*$/.test(input.trim()) ? 0 : undefined;
  const months: Record<string, number> = {一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
  return months[match[1]] ?? Number(match[1]);
}

export function referencesOpenTable(input: string) {
  // Changes to files and open-ended unrelated questions do not enter this
  // read-only analysis path. Explicit references are intentionally conservative.
  return /(?:这(?:张|份|个)表|表(?:格)?里|表中|这些数据|这几个月|这列|这一行)/.test(input)
    && /(?:为什么|为何|解释|分析|对比|比较|原因|是多少|多少)/.test(input)
    && !/写入|覆盖|删除|保存|修改文件/.test(input);
}
