import { describe, expect, it } from "vitest";
import { decidePresentation, readingMessages, sameWorkspaceScope } from "../src/intentPresentation";
import type { ChatMessage } from "../src/client";

const message = (id: number, role: string, status = "完成", reply_to: number | null = null): ChatMessage =>
  ({id, role, status, reply_to, body: String(id), detail:{}, item:null, created:"2026-12-14T00:00:00Z"});

describe("intent presentation", () => {
  it("keeps only the current and in-flight turns in reading mode", () => {
    const history = [message(1,"用户"), message(2,"云仪","完成",1), message(3,"用户","发送中"),
      message(-3,"云仪","生成中",3), message(4,"用户"), message(5,"云仪","完成",4)];
    expect(readingMessages(history).map(m => m.id)).toEqual([3,-3,4,5]);
    expect(history).toHaveLength(6);
  });
  it("keeps foreground after background activity adds a newer record", () => {
    const latest = [{...message(20,"用户"),body:"汇总任务"}, message(21,"云仪","完成",20),
      {...message(22,"用户"),body:"后台登记"}];
    expect(readingMessages(latest,undefined,{text:"汇总任务",after:19}).map(m => m.id)).toEqual([20,21]);
  });
  it("keeps in-place results and only switches to a different verified workspace", () => {
    const current = {structured: 10};
    expect(decidePresentation({id:1}, current)).toEqual({kind:"keep"});
    expect(decidePresentation({id:2, structured:10}, current)).toEqual({kind:"keep"});
    expect(decidePresentation({id:3, structured:20}, current)).toEqual({kind:"workspace",task:{kind:"structured",id:20}});
  });
  it("accepts only a layout carrying the visible task and version", () => {
    const scope = {kind:"structured", id:10, version:2} as const;
    expect(decidePresentation({id:3, workspace_view:"compare_results", workspace_scope:scope},{}))
      .toEqual({kind:"composition", arrangement:"compare", scope});
    expect(sameWorkspaceScope(scope,scope)).toBe(true);
    expect(sameWorkspaceScope(scope,undefined)).toBe(false);
    expect(sameWorkspaceScope(scope,{...scope,version:1})).toBe(false);
  });

});
