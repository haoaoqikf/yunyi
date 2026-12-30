import type { ResourceReference } from "./contracts/resource";
import { useEffect, useRef, useState } from "react";
import { call, errorText } from "./client";
import { Button } from "./design-system/components/Button";
import { useResourceUrl } from "./resource";
import {readViewState, saveViewState} from "./viewState";
import { SortableTable } from "./Table";

type Sheet = { sheet: number; sheets: string[]; columns: string[]; rows: string[][]; truncated: boolean; filter_note: string };

export function TableResource({resource, months: changedMonths}: {resource: ResourceReference; months?: number}) {
  const [sheet, setSheet] = useState(() => readViewState(resource).sheet ?? 0);
  const months = changedMonths ?? readViewState(resource).months ?? 0;
  const query = `${sheet}/${months}`;
  const [loaded, setLoaded] = useState<{query: string; page: Sheet}>();
  const [failed, setFailed] = useState<{query: string; text: string}>();
  const currentPage = loaded?.query === query ? loaded.page : undefined;
  // Keep the same sheet, DOM and sort state during a date filter. Never show
  // a previous sheet under the next sheet label.
  const page = currentPage ?? (loaded?.page.sheet === sheet ? loaded.page : undefined);
  const failure = failed?.query === query ? failed.text : "";
  const sheets = loaded?.page.sheets ?? [];
  const [retry, setRetry] = useState(0);
  const [downloadAttempt, setDownloadAttempt] = useState<number | null>(null);
  const downloadControl = useRef<HTMLDivElement>(null);
  function prepareDownload() {
    // Keep the keyboard in this control when its button is replaced by status
    // text and then a retry button or a download link.
    const control = downloadControl.current;
    if (control?.contains(document.activeElement)) control.focus({ preventScroll: true });
    setDownloadAttempt(value => (value ?? -1) + 1);
  }
  useEffect(() => {
    let current = true;
    setFailed(undefined);
    void call<Sheet>("resource.preview_table", {id: resource.id, version: resource.version, sheet, months})
      .then(value => { if (current) { setLoaded({query, page: value}); saveViewState(resource, {sheet, months}); } },
        error => { if (current) setFailed({query, text: errorText(error)}); });
    return () => { current = false; };
  }, [resource.id, resource.version, sheet, months, query, retry]);
  return <section className="table-reader" aria-label="只读表格">
    <div className="table-reader-tools">
      {sheets.length > 1 && <label>工作表 <select value={sheet}
        onChange={event => {
          const next = Number(event.target.value);
          saveViewState(resource, {sheet: next});
          setSheet(next);
        }}>
        {sheets.map((name, index) => <option key={index} value={index}>{name}</option>)}
      </select></label>}
      <div ref={downloadControl} role="group" aria-label="原表下载" tabIndex={-1}>
        {downloadAttempt === null ? <Button variant="quiet" onClick={prepareDownload}>下载原表</Button>
          : <TableDownload key={downloadAttempt} resource={resource} onRetry={prepareDownload} />}
      </div>
    </div>
    {!failure && currentPage?.filter_note && <p className="table-reader-note" aria-label="日期筛选">{currentPage.filter_note}</p>}
    {failure ? <p role="status">{failure} <Button variant="bare" onClick={() => setRetry(n => n + 1)}>重试</Button></p>
      : !currentPage ? <p role="status">正在读取表格…</p> : null}
    <div hidden={!currentPage}>
      {page && (page.columns.length ? <SortableTable key={page.sheet} label={page.sheets[page.sheet]} columns={page.columns} rows={currentPage?.rows ?? []} />
        : <p>这张表没有内容。</p>)}
      {currentPage?.columns.length && currentPage.rows.length === 0 ? <p className="table-reader-note">
        {currentPage.filter_note ? "这个日期范围没有匹配记录。" : "这张表只有列名，没有数据行。"}
      </p> : null}
    </div>
    {!failure && page?.truncated && <p className="table-reader-note">仅预览前 120 条数据和 20 列；可下载原表查看全部。</p>}
  </section>;
}

function TableDownload({resource, onRetry}: {resource: ResourceReference; onRetry: () => void}) {
  const {url, error} = useResourceUrl(resource);
  return error ? <><span role="status">{error}</span>{" "}
      <Button variant="quiet" onClick={onRetry}>重试下载</Button></>
    : url ? <a href={url} download={resource.name}>保存原表</a>
    : <span role="status">正在读取原文件…</span>;
}
