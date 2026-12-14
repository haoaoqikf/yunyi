import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramNode } from "../src/panel/DiagramNode";
import { detourLayout, logicalReturns } from "../src/panel/flowLayout";

const flow = (edges: DiagramEdge[]): DiagramNode => ({
  type:"diagram", kind:"flow", nodes:["entry","decision","repair","done"].map(id=>({id,label:id})), edges,
});

describe("flow feedback", () => {
  it("retains the feedback connection regardless of layout coordinates", () => {
    const retry = {from:"repair",to:"decision"};
    expect([...logicalReturns(flow([
      {from:"entry",to:"decision"},{from:"decision",to:"repair"},{from:"decision",to:"done"},retry,
    ]))]).toEqual([retry]);
  });
  it("does not treat an acyclic graph as a retry when authored out of order", () => {
    expect(logicalReturns(flow([{from:"done",to:"entry"},{from:"entry",to:"decision"}]))).toEqual(new Set());
  });
});

describe("authored detour layout", () => {
  const layout: DiagramNode = {type:"diagram",kind:"flow",flowLanes:2,
    nodes:[
      {id:"a",label:"Receive",rank:0,lane:0,shape:"terminal"},
      {id:"b",label:"Ready?",rank:1,lane:0,shape:"decision"},
      {id:"c",label:"Dispatch",rank:2,lane:0,shape:"terminal"},
      {id:"d",label:"Supplement",rank:1,lane:1},
    ],
    edges:[{from:"a",to:"b"},{from:"b",to:"c"},{from:"b",to:"d",label:"No"},{from:"d",to:"b",label:"Review"}],
  };
  it("keeps the main sequence straight and unambiguously routes the return", () => {
    const result = detourLayout(layout)!;
    expect(result.routes.get("a/b")!.target.x).toBe(result.routes.get("b/c")!.target.x);
    expect(result.routes.get("b/d")!.source.y).toBe(result.routes.get("b/d")!.target.y);
    expect(result.routes.get("d/b")!.target.y).toBeLessThan(result.routes.get("d/b")!.source.y + 1);
  });
  it("does not reinterpret a graph that crosses to another lane", () => {
    expect(detourLayout({...layout,edges:[...layout.edges,{from:"a",to:"d"}]})).toBeUndefined();
  });
});
