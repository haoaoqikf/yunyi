import type { ReactNode } from "react";
import { composerLimits } from "virtual:yunyi-protocol";
import { IconButton } from "../design-system/components/IconButton";
import { Textarea } from "../design-system/components/Textarea";
import { Icon } from "../design-system/icons/Icon";
import type { useAttachments } from "./useAttachments";
import type { useComposerDraft } from "./useComposerDraft";

const mib = 1024 * 1024;

export function ComposerForm({ composer, attachments, editor, busy, offlineBlocked, placeholder, acceptsAppend, submit, children }: {
  composer: ReturnType<typeof useComposerDraft>;
  attachments: ReturnType<typeof useAttachments>;
  editor: React.RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  offlineBlocked: boolean;
  placeholder: string;
  acceptsAppend?: boolean;
  submit: () => void;
  children: ReactNode;
}) {
  const { input, setInput, inputTooLarge, draftNotSaved } = composer;
  const { drafts, missingDrafts, setDrafts, setMissingDrafts, filesReading, composerRevision,
    filePicker, pickerStatus, setPickerStatus, openAttachmentPicker, addFiles } = attachments;
  const append = Boolean(acceptsAppend && /新增|补充|追加|补拍/.test(input));
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {(drafts.length > 0 || missingDrafts.length > 0) && (
        <div className="attachment-drafts" aria-label={missingDrafts.length ? "待发送附件"
          : drafts[0]?.kind === "analysis" ? "待分析的材料" : "待发送的图片"}>
          {missingDrafts.length > 0 && <p className="attachment-missing-hint" role="status" id="composer-attachment-hint">
            附件未随草稿恢复。请重新选择，或移除不再需要的附件。
          </p>}
          {missingDrafts.map((draft, index) => (
            <div className="attachment-draft attachment-draft-missing" key={`missing-${draft.name}-${index}`}>
              <span className="analysis-file-draft" title={draft.name}><Icon name="file" size="small" />{draft.name}</span>
              <small>需要重新选择</small>
              <IconButton compact variant="default" icon="close" label={`移除待重新选择的 ${draft.name}`}
                onClick={event => {
                  if (event.detail === 0) editor.current?.focus({preventScroll:true});
                  composerRevision.current++;
                  setMissingDrafts(current => current.filter((_, i) => i !== index));
                }} />
            </div>
          ))}
          {drafts.map((draft, index) => (
            <div className="attachment-draft" key={`${draft.name}-${index}`}>
              {draft.kind === "image" ? <img src={draft.preview} alt={draft.name} />
                : <span className="analysis-file-draft" title={draft.name}><Icon name="file" size="small" />{draft.name}</span>}
              <IconButton compact variant="default" icon="close"
                label={`移除 ${draft.name}`}
                onClick={event => {
                  if (event.detail === 0) editor.current?.focus({preventScroll:true});
                  composerRevision.current++;
                  setDrafts((current) => current.filter((_, i) => i !== index));
                }}
              />
            </div>
          ))}
        </div>
      )}
      {children}
      <input
        ref={filePicker}
        type="file"
        accept="image/*,.xlsx,.csv,.pdf,.json"
        multiple
        hidden
        onChange={(event) => {
          setPickerStatus("");
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void addFiles(files, append);
        }}
      />
      <IconButton className="attach-image" icon="add" label="添加图片或分析文件"
        disabled={busy || filesReading || drafts.length >= (drafts[0]?.kind === "analysis" ? 12 : 4)}
        onClick={openAttachmentPicker}
      />
      {(inputTooLarge || draftNotSaved || filesReading || pickerStatus) && <p className="composer-draft-status" id="composer-draft-status" role="status">
        {pickerStatus}
        {inputTooLarge && `指令超过 ${composerLimits.inputBytes / mib} MB，原文未截断、未发送。请拆分后再试。`}
        {draftNotSaved && " 无法保存到草稿，刷新前请先复制原文。"}
        {filesReading && " 正在读取附件…"}
      </p>}
      <Textarea variant="composer"
        ref={editor}
        onFocus={() => setPickerStatus("")}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData.files);
          if (files.some(file => file.type.startsWith("image/") || /\.(?:xlsx|csv|pdf|json)$/i.test(file.name))) {
            event.preventDefault();
            const plain = event.clipboardData.getData("text/plain");
            if (plain) {
              const target = event.currentTarget;
              target.setRangeText(plain, target.selectionStart, target.selectionEnd, "end");
              composerRevision.current++;
              setInput(target.value);
            }
            void addFiles(files, append);
          }
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            event.nativeEvent.keyCode !== 229
          ) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        aria-label="消息"
        aria-invalid={inputTooLarge || undefined}
        aria-describedby={inputTooLarge || draftNotSaved || filesReading ? "composer-draft-status" : undefined}
        value={input}
        onChange={(e) => { composerRevision.current++; setInput(e.target.value); }}
        placeholder={placeholder}
      />
      <IconButton variant="primary" icon="up" label="发送"
        type="submit"
        aria-describedby={missingDrafts.length ? "composer-attachment-hint" : undefined}
        disabled={inputTooLarge || busy || filesReading || missingDrafts.length > 0 || offlineBlocked ||
          (!input.trim() && !drafts.length)}
      />
    </form>
  );
}
