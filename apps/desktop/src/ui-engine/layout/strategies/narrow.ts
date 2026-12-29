import {dedicated, singleLimit, type LayoutInput, type LayoutRow} from "../types";
import {measuredHeight} from "../../../pageLayout";

/** Phone-first reading sequence; only genuinely small readable peers share
 * one row. Unbounded visuals use the available width, not desktop scaling. */
export function narrowRows({units,width,gap}:LayoutInput):LayoutRow[] {
  const rows:LayoutRow[]=[];
  const half=(width-gap)/2;
  const compact=(i:number)=> {
    const item=units[i];
    return item && !dedicated(item) && !item.measure.controls &&
      item.measure.min<=half && measuredHeight(item.measure,half)<=180;
  };
  for(let i=0;i<units.length;i++){
    const item=units[i];
    if(compact(i)&&compact(i+1)){
      rows.push({ids:[item.unit.id,units[i+1].unit.id],spans:[6,6],limits:[half,half]});
      i++;
    }else rows.push({ids:[item.unit.id],spans:[12],limits:[singleLimit(item,width)]});
  }
  return rows;
}
