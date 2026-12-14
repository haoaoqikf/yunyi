/** Closed navigation vocabulary. Arbitrary model text cannot route the shell. */
export function workspaceIntent(input: string) {
  const text = input.trim().replace(/[。！？!?]+$/, "");
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|显示|回看)(?:连续对话|对话记录|聊天记录)$/.test(text))
    return { kind: "transcript" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:打开|查看|进入)(?:云仪)?(?:设置|偏好设置)$/.test(text))
    return { kind: "settings" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:返回对话|回到对话|切回对话|收起(?:当前)?(?:内容|界面|预览|工作台)?)$|^(?:先)?(?:闲聊|聊聊)$/.test(text))
    return { kind: "conversation" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:继续工作|继续(?:当前|之前的)?分析|(?:回到|接着看)(?:上次|刚才|之前)(?:的|那份|那个|那项)?(?:分析|报表|工作台))$/.test(text))
    return { kind: "work" } as const;
  if (/^(?:请(?:帮我)?|帮我)?\s*(?:继续查看|(?:看(?:看|一下)?|查看|打开)(?:这份|那份|刚才的)?(?:原文|原始文档|原始文件))$/.test(text))
    return { kind: "source" } as const;
  return null;
}
