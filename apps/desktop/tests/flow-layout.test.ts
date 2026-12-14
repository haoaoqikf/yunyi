import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramNode } from "../src/panel/DiagramNode";
import { logicalReturns } from "../src/panel/flowLayout";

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
