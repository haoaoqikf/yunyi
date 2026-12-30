import type { PanelNode, PanelStateDecl, PanelInputValue } from "../contracts/panel";
import {useContext, useId, useState} from "react";
import { CheckField, TextArea, TextInput } from "../design-system/components/FormControls";
import { Button } from "../design-system/components/Button";
import { RangeSlider } from "../design-system/components/Slider";
import { PanelActionContext } from "./focus";
import { describeInput, requiredComplete, validInput } from "./controls";
import { usePanel } from "./runtime";
import "./controls.css";

type Extended = Extract<PanelNode,{type:"input"|"multi"|"date"|"range"}>;

export function ChoiceGroup({decl,value,variant,change}:{
  decl:PanelStateDecl;value:number;variant:"radio"|"segmented";change:(n:number)=>void;
}) {
  const group = useId();
  return <fieldset className="panel-input panel-choice-group" data-variant={variant}>
    <legend className="panel-input-label">{decl.label}</legend>
    <div className="panel-choice-options">{decl.options?.map(option=><label key={option.value} className="panel-choice">
      <input type="radio" name={group} checked={value===option.value} onChange={()=>change(option.value)}/>
      <span>{option.label}</span>
    </label>)}</div>
  </fieldset>;
}

export function ExtendedControl({node}:{node:Extended}) {
  const {values,set,declaration}=usePanel();
  const [dateError,setDateError]=useState(false);
  const decl=declaration(node.bind);
  if(!decl)return null;
  const value=values[decl.name] ?? decl.default;
  const change=(next:PanelInputValue)=>set(decl.name,next);
  const incomplete=!requiredComplete(decl,value);
  if(node.type==="input"){
    const props={value:typeof value==="string"?value:"",placeholder:decl.placeholder, maxLength:decl.maxLength??400,
      required:decl.required,"aria-invalid":incomplete || undefined,
      onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>change(e.currentTarget.value)};
    return <label className="panel-input"><span className="panel-input-label">{decl.label}</span>
      {node.variant==="multiline"?<TextArea rows={3} {...props}/>:<TextInput type="text" {...props}/>}
      {incomplete&&<span className="panel-hint">请填写此项</span>}
    </label>;
  }
  if(node.type==="multi"){
    const selected=Array.isArray(value)?value as number[]:[];
    return <fieldset className="panel-input panel-choice-group">
      <legend className="panel-input-label">{decl.label}</legend>
      <div className="panel-choice-options">{decl.options?.map(option=><CheckField key={option.value}
        checked={selected.includes(option.value)} onChange={e=>change(e.currentTarget.checked?[...selected,option.value]:selected.filter(v=>v!==option.value))}>
        {option.label}
      </CheckField>)}</div>
      {incomplete&&<span className="panel-hint">请至少选择一项</span>}
    </fieldset>;
  }
  if(node.type==="date"){
    const pair=decl.mode==="range";
    const fields=Array.isArray(value)?value as string[]:[String(value)];
    return <fieldset className="panel-input panel-choice-group"><legend className="panel-input-label">{decl.label}</legend>
      <div className="panel-date-fields">{fields.map((date,i)=><label key={i} className="panel-date-field">
        {pair&&<span>{i?"结束":"开始"}</span>}
        <TextInput type={decl.mode==="datetime"?"datetime-local":"date"} aria-label={pair?decl.label+(i?"结束":"开始"):decl.label}
          value={date} min={typeof decl.min==="string"?decl.min:undefined} max={typeof decl.max==="string"?decl.max:undefined}
          onChange={e=>{
            const next=fields.map((v,j)=>j===i?e.currentTarget.value:v);
            const candidate=pair?next:next[0];
            if(validInput(decl,candidate)){setDateError(false);change(candidate);}else setDateError(true);
          }}/>
      </label>)}</div>{dateError&&<span className="panel-hint" role="status">请输入有效日期，开始不得晚于结束。原值保留。</span>}
    </fieldset>;
  }
  const range = Array.isArray(value) ? value as [number,number] : [Number(decl.min),Number(decl.max)] as [number,number];
  const display=(v:number)=>v.toLocaleString("zh-CN",{maximumFractionDigits:8})+(decl.unit?" "+decl.unit:"");
  return <div className="panel-input"><span className="panel-input-label">{decl.label}<strong>{describeInput(decl,range)}{decl.unit?" "+decl.unit:""}</strong></span>
    <RangeSlider min={Number(decl.min)} max={Number(decl.max)} step={decl.step??1} values={range}
      labels={[decl.label+"下限",decl.label+"上限"]} display={display} change={change}/>
  </div>;
}

export function ControlButton({node}:{node:Extract<PanelNode,{type:"button"}>}){
  const action=useContext(PanelActionContext);
  const {panel,values,reset}=usePanel();
  const [status,setStatus]=useState("");
  const complete=panel.state.every(d=>requiredComplete(d,values[d.name]));
  const variant=node.variant??(node.action==="submit"?"primary":"default");
  return <div className="panel-control-action"><Button variant={variant==="primary"?"default":variant}
    className={variant==="primary"?"panel-action-primary":undefined}
    disabled={node.action!=="reset"&&!complete} onClick={()=>{
    if(node.action==="reset"){reset();setStatus("已重置");return;}
    const ok=action?.(node.action);
    setStatus(ok?(node.action==="submit"?"已准备参数，请在输入框发送。":"已应用当前条件。"):"当前无法提交，请保留原参数后再试。");
  }}>{node.label}</Button>
  {status&&<span className="panel-action-status" role="status">{status}</span>}</div>;
}
