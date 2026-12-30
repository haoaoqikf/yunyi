// @vitest-environment jsdom
import { expect, it } from "vitest";
import { submissionFiles, submissionTarget, submissionViewport } from "../src/composer/submission";
import { browserClient, connectionNotice, mobileClient } from "../src/host/capabilities";

const scope = {
  text: "继续分析", workbench: 13, structuredVisible: false, workspaceVisible: true, explicitReference: false,
};

it("只在可继续的工作区隐式选择分析，显式引用优先", () => {
  expect(submissionTarget(scope).selectedTask).toBe(13);
  expect(submissionTarget({ ...scope, explicitReference: true }).selectedTask).toBeUndefined();
  expect(submissionTarget({ ...scope, workspaceVisible: false })).toMatchObject({
    selectedTask: undefined, followWorkspace: false,
  });
});

it("CSV 更新、其他材料补拍和普通图片分别选择正确的提交目标", () => {
  const csv = { ...scope, workbench: undefined, structuredVisible: true,
    structured: { id: 42, acceptsAppend: true, domain: "csv" }, fileKind: "analysis" as const };
  expect(submissionTarget({ ...csv, text: "请替换当前 CSV 数据。" })).toMatchObject({
    selectedStructured: 42, structuredSubmission: true, followWorkspace: false,
  });
  expect(submissionTarget({ ...csv, text: "补拍照片", fileKind: "image" })).toMatchObject({
    selectedStructured: undefined, structuredSubmission: false,
  });
  const photo = { ...csv, text: "补拍照片", fileKind: "image" as const,
    structured: { id: 43, acceptsAppend: true } };
  expect(submissionTarget(photo)).toMatchObject({ selectedStructured: 43, structuredSubmission: true });
  expect(submissionTarget({ ...photo, explicitReference: true }).selectedStructured).toBeUndefined();
});

it("消息附件与分析材料分别组装，只发送对应协议字段", () => {
  const draft = { name: "照片.png", media_type: "image/png", content_base64: "AQID", preview: "本地预览" };
  expect(submissionFiles([draft], false)).toEqual({
    attachments: [{ name: "照片.png", media_type: "image/png", content_base64: "AQID" }],
  });
  expect(submissionFiles([draft], true)).toEqual({
    structured_files: [{ name: "照片.png", content_base64: "AQID" }],
  });
  expect(submissionFiles([], false)).toEqual({});
});

it("提交时选择首个可见容器，焦点高度优先并限制最大尺寸", () => {
  const lane = document.createElement("div");
  const thread = document.createElement("div");
  Object.defineProperties(lane, { clientWidth: { value: 9000 }, clientHeight: { value: 640 } });
  expect(submissionViewport([null, thread, lane], thread, false)).toEqual({ width: 8192, height: 640 });
  thread.style.setProperty("--focus-viewport-height", "520px");
  expect(submissionViewport([lane], thread, true)).toEqual({ device: "mobile", width: 8192, height: 520 });
});

it("断线提示与宿主能力采用同一客户端标记", () => {
  const meta = document.createElement("meta");
  meta.name = "yunyi-client";
  document.head.append(meta);
  try {
    expect(connectionNotice(true)).toContain("本地核心");
    meta.content = "web";
    expect(browserClient()).toBe(true);
    expect(connectionNotice(true)).toContain("网页");
    meta.content = "android";
    expect(browserClient()).toBe(false);
    expect(mobileClient()).toBe(true);
    expect(connectionNotice(true)).toContain("局域网");
  } finally {
    meta.remove();
  }
});
