import { ChatProvider, EventType, useThread, type ChatLLM, type ChatStorage, type Thread } from "@openuidev/react-headless";
import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import { call, type ChatSendResult } from "../client";


const localThread: Thread = { id: "yunyi-local", title: "连续对话", createdAt: 0 };
const storage: ChatStorage = {
  thread: {
    listThreads: async () => ({ threads: [localThread] }),
    createThread: async () => localThread,
    // 历史通过核心的时间线接口加载，SDK 不重复持有消息或写盘。
    getMessages: async () => [],
    updateThread: async () => localThread,
    deleteThread: async () => { throw new Error("聊天组件不能删除本地会话。"); },
  },
};

export type LocalQuestion = {
  text: string;
  reference?: string | null;
  focus?: object;
  attachments?: { name: string; media_type: string; content_base64: string }[];
};
type Request = {
  question: LocalQuestion;
  result?: ChatSendResult;
  error?: unknown;
};
const pendingRequest = createContext<{ current: Request | null } | null>(null);

export function DesktopConversation({ children }: { children: ReactNode }) {
  const request = useRef<Request | null>(null);
  const llm = useMemo<ChatLLM>(() => ({
    async send({ threadId, messages, signal }) {
      const active = request.current;
      if (!active || signal.aborted || threadId !== localThread.id
        || messages.at(-1)?.content !== active.question.text)
        return new Response("没有匹配的本地问题。", { status: 409 });
      // SDK 控制提交和在途状态。本地核心的快照另由消息视图投影，不能转成只追加的文本。
      try {
        active.result = await call<ChatSendResult>("chat.send", active.question);
      } catch (error) {
        active.error = error;
      }
      return new Response("");
    },
    streamProtocol: {
      async *parse() {
        const active = request.current;
        if (active?.error !== undefined)
          yield { type: EventType.RUN_ERROR, message: active.error instanceof Error ? active.error.message : "发送失败。" };
      },
    },
  }), []);
  return <ChatProvider llm={llm} storage={storage}>
    <pendingRequest.Provider value={request}>{children}</pendingRequest.Provider>
  </ChatProvider>;
}

export function useDesktopQuestion() {
  const pending = useContext(pendingRequest)!;
  const process = useThread((thread) => thread.processMessage);
  const clear = useThread((thread) => thread.setMessages);
  const sending = useThread((thread) => thread.isRunning);
  const send = useCallback(async (question: LocalQuestion) => {
    if (pending.current) throw new Error("已经有一条问题正在发送。");
    const active: Request = { question };
    pending.current = active;
    try {
      await process({ role: "user", content: question.text });
      if (active.error !== undefined) throw active.error;
      if (!active.result) throw new Error("本地问题未能发送。");
      return active.result;
    } finally {
      pending.current = null;
      // 不保存、更不重发 SDK 的乐观消息。SQLite 时间线始终是唯一权威。
      clear([]);
    }
  }, [clear, pending, process]);
  return { send, sending };
}
