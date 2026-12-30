import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { composerLimits } from "virtual:yunyi-protocol";
import { errorText } from "../client";
import { readAttachmentReminders, resolveAttachmentReminders, writeAttachmentReminders } from "../composerAttachmentDraft";

interface ComposerDraft {
  kind: "image" | "analysis";
  size: number;
  name: string;
  media_type: string;
  content_base64: string;
  preview: string;
}

function readDraft(file: File, kind: ComposerDraft["kind"]): Promise<ComposerDraft> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取附件失败。"));
    reader.onload = () => {
      const value = String(reader.result ?? "");
      const comma = value.indexOf(",");
      if (comma < 0) {
        reject(new Error("读取附件失败。"));
        return;
      }
      resolve({
        kind,
        size: file.size,
        name: file.name || "截图.png",
        media_type: file.type || "image/png",
        content_base64: value.slice(comma + 1),
        preview: kind === "image" ? value : "",
      });
    };
    reader.readAsDataURL(file);
  });
}

export function useAttachments(setNotice: (notice: string) => void) {
  const [drafts, renderDrafts] = useState<ComposerDraft[]>([]);
  const [missingDrafts, renderMissingDrafts] = useState(() => {
    try { return readAttachmentReminders(sessionStorage); } catch { return []; }
  });
  const currentDrafts = useRef(drafts);
  const currentMissingDrafts = useRef(missingDrafts);
  function setDrafts(update: ComposerDraft[] | ((current: ComposerDraft[]) => ComposerDraft[])) {
    currentDrafts.current = typeof update === "function" ? update(currentDrafts.current) : update;
    renderDrafts(currentDrafts.current);
  }
  function setMissingDrafts(update: (current: typeof missingDrafts) => typeof missingDrafts) {
    currentMissingDrafts.current = update(currentMissingDrafts.current);
    renderMissingDrafts(currentMissingDrafts.current);
  }
  const [filesReading, setFilesReading] = useState(false);
  const fileReadInProgress = useRef(false);
  const pendingFileBatches = useRef<{ files: File[]; workspaceImage: boolean }[]>([]);
  useLayoutEffect(() => {
    try { writeAttachmentReminders(sessionStorage, [...drafts, ...missingDrafts]); }
    catch { /* inaccessible session storage is not a composition failure */ }
  }, [drafts, missingDrafts]);
  const composerRevision = useRef(0);
  const filePicker = useRef<HTMLInputElement>(null);
  const [pickerStatus, setPickerStatus] = useState("");
  useEffect(() => {
    const picker = filePicker.current;
    const cancel = () => setPickerStatus("");
    picker?.addEventListener("cancel", cancel);
    return () => picker?.removeEventListener("cancel", cancel);
  }, []);

  function openAttachmentPicker() {
    const picker = filePicker.current;
    if (!picker) return;
    // 在本次点击的用户激活期内同步打开，不能等待核心连接或其他异步操作。
    setPickerStatus("正在打开文件选择窗口…");
    try {
      if (picker.showPicker) picker.showPicker();
      else picker.click();
    } catch {
      setPickerStatus("无法打开文件选择窗口。请重试，或直接粘贴图片或文件。");
    }
  }

  async function readFileBatch(files: File[], workspaceImage: boolean) {
    const ready = currentDrafts.current;
    const missing = currentMissingDrafts.current;
    const analysisMedia = /\.(?:xlsx|csv|pdf|json)$/i;
    const photoBatch = files.some(file => /\.json$/i.test(file.name))
      || [...ready, ...missing].some(file => /\.json$/i.test(file.name)) || workspaceImage;
    const analysis = files.filter(file => analysisMedia.test(file.name)
      || (photoBatch && /\.(?:png|jpe?g)$/i.test(file.name)));
    const images = files.filter(file => file.type.startsWith("image/") && !analysis.includes(file));
    if (analysis.length && (images.length || ready.some(draft => draft.kind === "image"))
        || images.length && ready.some(draft => draft.kind === "analysis")) {
      return "图片和分析材料请分开提交。";
    }
    const kind = analysis.length ? "analysis" : "image";
    const selected = analysis.length ? analysis : images;
    const limit = analysis.length ? 12 : 4;
    if (selected.length !== files.length || !selected.length) {
      return "请选择图片，或使用 XLSX、CSV、PDF、JSON 分析材料。";
    }
    if (ready.length + selected.length > limit) return `一次最多添加 ${limit} ${kind === "image" ? "张图片" : "份分析材料"}。`;
    const unresolved = resolveAttachmentReminders(missing, selected.map(file => ({
      kind, name: file.name || "截图.png", size: file.size,
    })));
    if (ready.length + selected.length + unresolved.length > 12) {
      return "请先移除不再需要的附件，再添加新文件。";
    }
    if (analysis.length && (analysis.some(file => file.size <= 0 || file.size > 5 * 1024 * 1024)
        || [...ready, ...analysis].reduce((sum, item) => sum + item.size, 0) > 12 * 1024 * 1024)) {
      return "分析材料单份最多 5 MB，合计最多 12 MB，不能为空。";
    }
    if (!analysis.length && images.some(file => !file.size || file.size > composerLimits.imageBytes)) {
      return `图片不能为空，单张最多 ${composerLimits.imageBytes / (1024 * 1024)} MB。`;
    }
    const next = await Promise.all(selected.map(file => readDraft(file, kind)));
    composerRevision.current++;
    setDrafts(current => [...current, ...next]);
    setMissingDrafts(current => resolveAttachmentReminders(current, next));
  }

  async function addFiles(files: File[], workspaceImage: boolean) {
    if (!files.length) return;
    // Paste can occur while the picker and send button are disabled. Keep its
    // File objects in order until the current batch has finished reading.
    if (files.length + pendingFileBatches.current.reduce((count, batch) => count + batch.files.length, 0) > 12) {
      setNotice("最多同时排队读取 12 份附件，请减少文件或等当前附件读完。");
      return;
    }
    pendingFileBatches.current.push({
      files, workspaceImage,
    });
    composerRevision.current++;
    if (fileReadInProgress.current) return;
    fileReadInProgress.current = true;
    setFilesReading(true);
    setNotice("");
    try {
      let batch;
      while ((batch = pendingFileBatches.current.shift())) {
        try {
          const warning = await readFileBatch(batch.files, batch.workspaceImage);
          if (warning) setNotice(warning);
        } catch (error) {
          setNotice(errorText(error));
        }
      }
    } finally {
      fileReadInProgress.current = false;
      setFilesReading(false);
    }
  }
  return { drafts, missingDrafts, setDrafts, setMissingDrafts, filesReading, fileReadInProgress,
    composerRevision, filePicker, pickerStatus, setPickerStatus, openAttachmentPicker, addFiles };
}
