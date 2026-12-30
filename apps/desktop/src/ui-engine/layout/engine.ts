import {wideRows} from "./strategies/wide";
import {narrowRows} from "./strategies/narrow";
import type {LayoutInput,LayoutTree} from "./types";
import {measuredHeight} from "../../pageLayout";

export function composeSemanticLayout(input:LayoutInput):LayoutTree{
  const strategy=input.width<680?"narrow":input.width<1040?"compact":"wide";
  return {strategy,rows:strategy==="narrow"?narrowRows(input):wideRows(input,strategy==="compact"?2:4)};
}

/** A single stable DOM child per semantic unit. Resizing changes CSS track
 * assignments only; React component identity and bound state stay mounted. */
export function semanticGrid(units:LayoutInput["units"],relations:LayoutInput["relations"]){
  return (element:HTMLElement|null)=>{
    if(!element)return;
    const children=Array.from(element.children) as HTMLElement[];
    if(children.length!==units.length)return;
    let previous=0, repaired=false, frame=0;
    const layout=(width:number, adjusted=units)=>{
      if(width<=0)return;
      const gap=parseFloat(getComputedStyle(element).columnGap)||16;
      const tree=composeSemanticLayout({units:adjusted,relations,width,gap});
      element.dataset.semanticStrategy=tree.strategy;
      let index=0;
      tree.rows.forEach((row,rowIndex)=>row.ids.forEach((_,i)=>{
        const cell=children[index++];
        cell.style.setProperty("--page-span",String(row.spans[i]));
        cell.style.setProperty("--page-limit",Number.isFinite(row.limits[i])?`${row.limits[i]}px`:"100%");
        cell.dataset.semanticRow=String(rowIndex);
        cell.dataset.semanticSpan=String(row.spans[i]);
        cell.dataset.semanticSolo=String(row.ids.length===1);
      }));
    };
    const check=()=>{
      if(repaired||!previous||element.closest('[data-status="生成中"]'))return;
      const rects=children.map(c=>c.getBoundingClientRect());
      const rows=new Map<string,number[]>();
      children.forEach((c,i)=>{
        const row=c.dataset.semanticRow??"";
        rows.set(row,[...(rows.get(row)??[]),i]);
      });
      const bad=[...rows.values()].filter(indices=>{
        if(indices.length<2||indices.some(i=>units[i].measure.controls))return false;
        const h=Math.max(...indices.map(i=>rects[i].height));
        const w=indices.reduce((n,i)=>n+rects[i].width,0);
        return indices.some(i=>h-rects[i].height>=120&&rects[i].height<h*.48&&rects[i].width*(h-rects[i].height)>=w*h*.16);
      });
      if(!bad.length)return;
      repaired=true;
      element.dataset.semanticRepair="true";
      const changed=new Set(bad.flat());
      const adjusted=units.map((item,i)=>{
        if(!changed.has(i)||!rects[i].width||!rects[i].height)return item;
        const base=item.measure;
        const estimate=measuredHeight(base,rects[i].width);
        const ratio=estimate>0?Math.max(.25,Math.min(4,rects[i].height/estimate)):1;
        return {...item,measure:{...base,height:base.height*ratio,heightAt:(width:number)=>measuredHeight(base,width)*ratio}};
      });
      layout(previous,adjusted);
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(check);};
    const resize=(width:number)=>{
      if(width<=0||Math.abs(width-previous)<1)return;
      previous=width;
      repaired=false;
      delete element.dataset.semanticRepair;
      layout(width);
      schedule();
    };
    const style=getComputedStyle(element);
    resize(element.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight));
    if(typeof ResizeObserver==="undefined")return ()=>cancelAnimationFrame(frame);
    const observer=new ResizeObserver(entries=>{
      const root=entries.find(entry=>entry.target===element);
      if(root)resize(root.contentRect.width);
      schedule();
    });
    observer.observe(element);
    children.forEach(child=>observer.observe(child));
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();};
  };
}
