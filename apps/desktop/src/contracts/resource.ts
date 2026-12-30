export interface ResourceReference {
  inline_visual?: true;
  id: string;
  version: number;
  kind: "image" | "video" | "document" | "code" | "pdf" | "web";
  name: string;
  /** UI-only flag: an explicit escape-hatch preview stops its runtime when hidden. */
  escape_html?: boolean;
}
export type ContentTarget = {kind:"web";url:string} | {kind:"resource";resource:ResourceReference};
