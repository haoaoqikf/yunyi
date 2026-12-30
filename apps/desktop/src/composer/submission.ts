import type { StructuredSnapshot } from "../contracts/workspace";

type SubmissionContext = {
  text: string;
  fileKind?: "analysis" | "image";
  workbench?: number;
  structured?: Pick<StructuredSnapshot, "id" | "domain" | "acceptsAppend">;
  structuredVisible: boolean;
  workspaceVisible: boolean;
  explicitReference: boolean;
};

export function submissionTarget(context: SubmissionContext) {
  const { text, fileKind, structured, workbench, structuredVisible, workspaceVisible, explicitReference } = context;
  const append = structured?.acceptsAppend && (structured.domain === "csv"
    ? /^(?:请)?(?:更新|替换|修订)(?:这份|当前)?\s*(?:CSV|数据|来源)(?:\s*(?:数据|来源))?[。！!]?$/i.test(text)
    : /新增|补充|追加|补拍/.test(text));
  // Explicit references take precedence over the analysis visible in the workspace.
  const implicit = workspaceVisible && !explicitReference;
  return {
    selectedTask: implicit && !fileKind ? workbench : undefined,
    selectedStructured: implicit && structuredVisible && (!fileKind || append) ? structured?.id : undefined,
    structuredSubmission: fileKind === "analysis" || Boolean(append && fileKind),
    followWorkspace: workspaceVisible && !fileKind,
  };
}

type SubmissionFile = { name: string; media_type: string; content_base64: string };

export function submissionFiles(files: readonly SubmissionFile[], structured: boolean) {
  if (structured) return {
    structured_files: files.map(({ name, content_base64 }) => ({ name, content_base64 })),
  };
  if (!files.length) return {};
  return {
    attachments: files.map(({ name, media_type, content_base64 }) => ({ name, media_type, content_base64 })),
  };
}

export function submissionViewport(lanes: (HTMLElement | null)[], thread: HTMLElement | null, mobile: boolean) {
  // The first submit can happen while the answer lane is still hidden.
  const measured = lanes.find(lane => lane?.clientWidth && lane.clientHeight);
  const focusHeight = Number.parseInt(thread?.style.getPropertyValue("--focus-viewport-height") ?? "", 10);
  const bound = (size: number) => Math.min(8192, Math.max(1, size));
  return {
    ...(mobile ? { device: "mobile" } : {}),
    width: bound(measured?.clientWidth || window.innerWidth),
    height: bound(focusHeight > 0 ? focusHeight : measured?.clientHeight || window.innerHeight - 96),
  };
}
