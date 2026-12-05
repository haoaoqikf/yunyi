const blockFence = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/;

export type ReplyBlock = { kind: "text" | "openui"; value: string; partial?: boolean };

export function splitReplyBlocks(body: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  // 不把普通代码示例中演示的标记认成实际动态界面。
  let buffer: string[] = [];
  let fence = "";
  let mode: ReplyBlock["kind"] = "text";
  for (const line of body.split("\n")) {
    const marker = line.match(blockFence);
    if (!fence && marker) {
      fence = marker[1];
      if (marker[2].trim().toLowerCase() === "yunyi-openui") {
        blocks.push({ kind: mode, value: buffer.join("\n") });
        buffer = [];
        mode = "openui";
        continue;
      }
    } else if (fence && marker && marker[1][0] === fence[0]
      && marker[1].length >= fence.length && !marker[2].trim()) {
      fence = "";
      if (mode === "openui") {
        blocks.push({ kind: mode, value: buffer.join("\n") });
        buffer = [];
        mode = "text";
        continue;
      }
    }
    buffer.push(line);
  }
  blocks.push({ kind: mode, value: buffer.join("\n"), partial: mode === "openui" });
  return blocks;
}
