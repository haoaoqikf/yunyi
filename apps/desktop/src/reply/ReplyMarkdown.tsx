import type { AnswerPresentation } from "../contracts/conversation";
import type { ResourceReference } from "../contracts/resource";
import { tableGeometry } from "../contentMeasure";
import { Children, cloneElement, isValidElement, createContext, memo, useContext, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import { textStyleAttributes } from "../design-system/textStyle";
import { ContentMeasure } from "../design-system/components/ContentMeasure";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import remend from "remend";
import { allowUrl, findResource, parseResourceHref } from "../resource";
import { InlineVideo, ResourceImage, ResourceChip, type OpenResource } from "../Resources";
import { jumpToTextParagraph } from "../viewState";
import { WebLink } from "../webLink";

const markdownPlugins = [remarkGfm, remarkCjkFriendly];
type ReplyMarkdownValue = {
  source: string;
  resources: ResourceReference[];
  onOpen: OpenResource;
  unfinished: boolean;
  metric: boolean;
};
const ReplyMarkdownContext = createContext<ReplyMarkdownValue | null>(null);
function MarkdownTable({node, children, ...table}: React.ComponentProps<"table"> & {node?: import("hast").Element}) {
  const rows = (node?.children ?? []).flatMap(section => section.type === "element"
    ? section.children.filter((row): row is import("hast").Element => row.type === "element" && row.tagName === "tr") : []);
  const cellText = (n:import("hast").ElementContent):string => n.type === "text" ? n.value : n.type === "element"
    ? (n.tagName === "img" ? String(n.properties.alt ?? "") : n.children.map(cellText).join("")) : "";
  const values = rows.map(row=>row.children.filter((n):n is import("hast").Element=>n.type==="element" && ["td","th"].includes(n.tagName)).map(cellText));
  const [header,...data] = values;
  const geometry = tableGeometry(header??[],data);
  const aligned = (items:React.ReactNode):React.ReactNode => Children.map(items,child=>{
    if (!isValidElement<{children?:React.ReactNode;align?:string; "data-align"?:string}>(child)) return child;
    if (child.type === "tr") { let column=0; return cloneElement(child,{},Children.map(child.props.children,cell=>{
      if (!isValidElement<{align?:string;"data-align"?:string}>(cell) || !["td","th"].includes(String(cell.type))) return cell;
      return geometry.cells[column++]?.numeric && !cell.props.align ? cloneElement(cell,{"data-align":"right"}) : cell;
    })); }
    if (["thead","tbody","tfoot"].includes(String(child.type))) return cloneElement(child,{},aligned(child.props.children));
    return child;
  });
  return <div className="table-scroll markdown-table" data-content-table="" role="region" aria-label="表格" tabIndex={0}
    style={{"--table-min":`${geometry.min}px`,"--table-ideal":`${geometry.ideal}px`} as React.CSSProperties}>
    <table {...table}>{geometry.ideal>0 && <colgroup>{geometry.cells.map((cell,i)=><col key={i} style={{width:`${cell.ideal/geometry.ideal*100}%`}} />)}</colgroup>}
      {aligned(children)}</table></div>;
}

export const components: Components = {
  p: function ReplyParagraph({node: _node, children, ...props}) {
    const metric = useContext(ReplyMarkdownContext)?.metric;
    return <p {...props}>{metric && typeof children === "string" ? <ContentMeasure text={children} /> : children}</p>;
  },
  a: function ReplyLink({ node, href, children, ...link }) {
    const { resources, onOpen, source, unfinished } = useContext(ReplyMarkdownContext)!;
    // GFM 会把还未写完的裸地址当链接。等尾部多一个分隔符或整条回复结束。
    const offset = node?.position?.start.offset;
    if (unfinished && href && offset != null && node?.position?.end.offset === source.length
      && !/^[\[<]/.test(source.slice(offset))) return <span>{children}</span>;
    const resource = findResource(resources, href ?? "");
    const paragraph = href ? parseResourceHref(href)?.paragraph : undefined;
    if (resource && paragraph && resource.kind === "document" && /\.txt$/i.test(resource.name)) {
      return <ResourceChip resource={resource} paragraph={paragraph} onOpen={(ref) => {
        jumpToTextParagraph(ref, paragraph);
        onOpen(ref);
      }} />;
    }
    if (resource && !paragraph) return resource.kind === "image"
      ? <ResourceImage resource={resource} alt={resource.name} onOpen={onOpen} />
      : <ResourceChip resource={resource} onOpen={onOpen} />;
    if (!href || href.startsWith("resource:")) {
      // 未登记的资源不会交给系统浏览器。
      return <span className="resource-missing">{children}</span>;
    }
    return <WebLink {...link} href={href}>{children}</WebLink>;
  },
  img: function ReplyImage({ node: _node, src, alt }) {
    const { resources, onOpen } = useContext(ReplyMarkdownContext)!;
    const resource = !parseResourceHref(src ?? "")?.paragraph ? findResource(resources, src ?? "") : null;
    if (!resource) return <span className="resource-missing">{alt || "外部图片不可显示"}</span>;
    if (resource.kind === "video") return <InlineVideo resource={resource} onOpen={onOpen} />;
    if (resource.kind === "image") return <ResourceImage resource={resource} alt={alt || resource.name} onOpen={onOpen} />;
    return <ResourceChip resource={resource} onOpen={onOpen} />;
  },
  table: MarkdownTable,
};

export const ReplyText = memo(function ReplyText({ text, formatted, unfinished = false, resources, onOpen, chapter, presentation }: {
  text: string;
  formatted: boolean;
  chapter?: boolean;
  presentation?: AnswerPresentation;
  unfinished?: boolean;
  resources: ResourceReference[];
  onOpen: OpenResource;
}) {
  // 补全只用于当前尾段的显示，不改正文、资源锚点或历史。截断的链接不产生可操作地址。
  const source = useMemo(() => unfinished
    ? remend(text, { linkMode: "text-only", katex: false })
    : text, [text, unfinished]);
  const typography = textStyleAttributes(presentation);
  const metric = typography["data-text-role"] === "metric";
  const context = useMemo(() => ({ source, onOpen, resources, unfinished, metric }), [source, onOpen, resources, unfinished, metric]);
  return (
    <div className={formatted ? "body markdown" : "body"} data-message-copy-body data-answer-surface="open" data-answer-chapter={chapter || undefined}
      data-answer-text-role={presentation?.role} data-answer-text-tone={presentation?.tone} {...typography}>
      {formatted ? (
        <ReplyMarkdownContext.Provider value={context}>
          <Markdown skipHtml urlTransform={allowUrl} remarkPlugins={markdownPlugins} components={components}>
            {source}
          </Markdown>
        </ReplyMarkdownContext.Provider>
      ) : text}
    </div>
  );
});
