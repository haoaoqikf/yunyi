import {measuredHeight} from "../../../pageLayout";
import {dedicated,singleLimit,TRACKS,type LayoutInput,type LayoutRow} from "../types";

/** Bounded ordered partitions of twelve tracks. Evaluate the entire semantic
 * sequence (including former region boundaries), not only its current row. */
function* spans(minimum:number[], remaining:number, i=0, prefix:number[]=[]):Generator<number[]> {
  if(i===minimum.length-1){
    if(remaining>=minimum[i])yield [...prefix,remaining];
    return;
  }
  const max=remaining-minimum.slice(i+1).reduce((a,b)=>a+b,0);
  for(let n=minimum[i];n<=max;n++)yield* spans(minimum,remaining-n,i+1,[...prefix,n]);
}

export function wideRows({units,relations,width,gap}:LayoutInput, maxPeers=4):LayoutRow[]{
  const pitch=(width+gap)/TRACKS;
  const cost=Array<number>(units.length+1).fill(Infinity);
  const chosen:LayoutRow[]=Array(units.length);
  cost[units.length]=0;
  const weight={primary:1.25,secondary:1,detail:.85};
  const related = new Map<string,number>();
  for(const relation of relations){
    const n=relation.type==="comparison"?100:relation.type==="explanation"||relation.type==="evidence"||relation.type==="composition"?80:0;
    if(n){
      related.set(relation.source+"\0"+relation.target,n);
      related.set(relation.target+"\0"+relation.source,n);
    }
  }
  for(let i=units.length-1;i>=0;i--){
    const item=units[i];
    const limit=singleLimit(item,width);
    // Never let a single-column fallback become an oversized empty card.
    const singleHeight=measuredHeight(item.measure,limit);
    const next=units[i+1];
    const laterPeer=next&&!dedicated(item)&&!dedicated(next)&&item.measure.min+next.measure.min+gap<=width
      &&Math.min(item.measure.height,next.measure.height)>=Math.max(item.measure.height,next.measure.height)*.48;
    cost[i]=singleHeight+gap+cost[i+1]+(laterPeer?25:0)+(related.get(item.unit.id+"\0"+next?.unit.id)??0);
    chosen[i]={ids:[item.unit.id],spans:[12],limits:[limit]};
    if(dedicated(item))continue;
    const minimum:number[]=[];
    for(let j=i;j<units.length&&j<i+maxPeers;j++){
      const current=units[j];
      if(dedicated(current))break;
      minimum.push(Math.max(1,Math.ceil((current.measure.min+gap)/pitch)));
      if(minimum.reduce((a,b)=>a+b,0)>TRACKS)break;
      if(j===i)continue;
      const row=units.slice(i,j+1);
      const ids=row.map(x=>x.unit.id);
      for(const candidate of spans(minimum,TRACKS)){
        const widths=candidate.map(n=>n*pitch-gap);
        const limits=widths.map((w,k)=>Math.min(w,row[k].measure.max??Infinity));
        const heights=limits.map((w,k)=>measuredHeight(row[k].measure,w));
        const tallest=Math.max(...heights);
        const empty=widths.reduce((sum,w,k)=>sum+w*tallest-limits[k]*heights[k],0);
        const severe=heights.some((h,k)=>tallest-h>=120&&h<tallest*.48&&widths[k]*(tallest-h)>=tallest*width*.16);
        if(severe&&!row.some(x=>x.measure.controls))continue;
        // Prefer space used for actual information, comparable visual scales,
        // and greater space for important content; do not move reading order.
        const preferred=row.map(x=>x.measure.ideal*weight[x.unit.importance]);
        const total=preferred.reduce((sum,n)=>sum+n,0);
        const distribution=candidate.reduce((sum,n,k)=>sum+Math.abs(n-preferred[k]/total*TRACKS)*12,0);
        const distortion=distribution+limits.reduce((sum,limit,k)=>sum+Math.abs(limit-Math.min(width,preferred[k]))*.035,0);
        let affinity=0;
        for(let a=0;a<ids.length;a++)for(let b=a+1;b<ids.length;b++)
          affinity+=related.get(ids[a]+"\0"+ids[b])??0;
        const boundary=related.get(ids.at(-1)+"\0"+units[j+1]?.unit.id)??0;
        const score=tallest+gap+empty/Math.max(1,width)*.6+distortion+boundary-affinity*.55+cost[j+1];
        if(score<cost[i]-0.001){
          cost[i]=score;
          chosen[i]={ids,spans:candidate,limits};
        }
      }
    }
  }
  const rows:LayoutRow[]=[];
  for(let i=0;i<units.length;i+=chosen[i].ids.length)rows.push(chosen[i]);
  return rows;
}
