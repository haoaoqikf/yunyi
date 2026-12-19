import { Icon } from "./design-system/icons/Icon";
import { Button } from "./design-system/components/Button";
import type { SurfaceBodyProps } from "./SurfaceHost";

const sizes = ["KiB", "MiB", "GiB", "TiB"];
const sizeFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
function readableFileSize(bytes: number) {
  let size = bytes / 1024, unit = 0;
  while (size >= 1024 && unit < sizes.length - 1) { size /= 1024; unit++; }
  return sizeFormatter.format(size) + " " + sizes[unit];
}

/** 文件卡：展示保存信息；只在核心提供时显示打开所在目录。 */
export function FileSurface({ surface, act, busy }: SurfaceBodyProps) {
  const name = surface.payload.name ?? "文件";
  const size = surface.payload.size;
  const knownSize = typeof size === "number" && Number.isSafeInteger(size) && size >= 0;
  const exactSize = knownSize ? `${size.toLocaleString("zh-CN")} 字节` : undefined;
  const readableSize = knownSize && size >= 1024 ? readableFileSize(size) : exactSize;
  return (
    <section className="surface-file" aria-label="文件">
      <h4 className="ds-surface-title">
        <Icon name="file" />
        {name}
      </h4>
      {surface.payload.path && surface.payload.path !== name && <p>{surface.payload.path}</p>}
      <p className="surface-detail">
        {surface.payload.state ?? "就绪"}
        {readableSize && <small title={exactSize} aria-label={exactSize}>{readableSize}</small>}
      </p>
      {surface.actions.some(({ id }) => id === "reveal") && (
        <Button className="surface-link" variant="quiet" disabled={busy} onClick={() => void act("reveal")}>打开所在目录</Button>
      )}
    </section>
  );
}
