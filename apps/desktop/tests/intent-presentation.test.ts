import type { ChatMessage } from "../src/contracts/conversation";
import { describe, expect, it } from "vitest";
import { decidePresentation, newerSharedQuestion, projectWorkspace, readingMessages, sameWorkspaceScope } from "../src/intentPresentation";

const message = (id: number, role: string, status = "完成", reply_to: number | null = null): ChatMessage =>
  ({id, role, status, reply_to, body: String(id), detail:{}, item:null, created:"2026-12-14T00:00:00Z"});

describe("intent presentation", () => {
  it("keeps only the foreground result in reading mode", () => {
    const history = [message(1,"用户"), message(2,"云仪","完成",1), message(3,"用户","发送中"),
      message(-3,"云仪","生成中",3), message(4,"用户"), message(5,"云仪","完成",4)];
    expect(readingMessages(history).map(m => m.id)).toEqual([4,5]);
    expect(history).toHaveLength(6);
  });
  it("keeps foreground after background activity adds a newer record", () => {
    const latest = [{...message(20,"用户"),body:"汇总任务"}, message(21,"云仪","完成",20),
      {...message(22,"用户"),body:"后台登记"}];
    expect(readingMessages(latest,undefined,{text:"汇总任务",after:19}).map(m => m.id)).toEqual([20,21]);
  });
  it("identifies a compacted submitted question by acknowledged id, never by its excerpt", () => {
    const history = [message(1,"用户"), message(2,"云仪","完成",1),
      {...message(3,"用户"), body:"相同前缀", body_preview:true as const}, message(4,"云仪","完成",3),
      {...message(5,"用户"), body:"相同前缀", body_preview:true as const}, message(6,"云仪","完成",5)];
    expect(readingMessages(history,undefined,{text:"相同前缀",after:2,previous:1}).map(m => m.id)).toEqual([1,2]);
    expect(readingMessages(history,undefined,{text:"相同前缀后的原文",after:2,previous:1,question:5}).map(m => m.id)).toEqual([5,6]);
  });
  it("allows an idle shared client to follow a newer ordinary question only after its own turn settles", () => {
    const intent={text:"原问题",after:0,question:1};
    const next=message(3,"用户","发送中");
    expect(newerSharedQuestion([message(1,"用户","发送中"),next],intent)).toBeUndefined();
    expect(newerSharedQuestion([message(1,"用户"),message(2,"云仪","完成",1),next],intent)?.id).toBe(3);
    expect(newerSharedQuestion([message(1,"用户"),{...next,detail:{navigation:"view"}}],intent)).toBeUndefined();
    expect(newerSharedQuestion([message(1,"用户"),next],{text:"原问题",after:0})).toBeUndefined();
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

  it("shares the same wide/compact rules across answer, workspace, and utilities", () => {
    for (const base of ["reading","workspace","utility"] as const) {
      const input = {base, hasContent:true, preview:true, placement:"compare", width:1400, height:900, pane:"preview"} as const;
      expect(projectWorkspace(input)).toMatchObject({joined:true,baseVisible:true,previewVisible:true,compactPair:false});
      expect(projectWorkspace({...input,width:430})).toMatchObject({joined:true,baseVisible:false,previewVisible:true,compactPair:true});
      expect(projectWorkspace({...input,width:430,pane:"content"})).toMatchObject({baseVisible:true,previewVisible:false});
    }
    expect(projectWorkspace({base:"reading",hasContent:true,preview:false,placement:"temporary",width:800,height:800,pane:"preview"}))
      .toMatchObject({readingVisible:true,expanded:false,previewVisible:false});
  });
});
