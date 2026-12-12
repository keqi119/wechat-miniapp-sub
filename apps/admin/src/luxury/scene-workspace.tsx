import {useCallback,useState,useEffect,type ReactNode} from 'react';
import '../checkbox-row.css';
import {api,date} from '../core';
import {FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {itemPath} from './models';
import {useRead,type Execute} from './workspace';
import {href,nameOf,schedule,verifyOrderPage,verifyOrderRecord,verifySceneAmendments,type Row} from './scene-models';
import './scene.css';
import {ReceiptOriginal} from './receipt-original';

type DocumentScope={orderId?:string;recordId?:string;idField?:string;bookingId?:string;schedule?:boolean};
export function useDocument<T>(url:string,permission:string,scope?:DocumentScope){
 const {orderId,recordId,idField,bookingId,schedule:checkSchedule}=scope||{};
 return useRead(useCallback(async(signal?:AbortSignal)=>{
  const value=await api.request<T>(url,{permission,signal});
  if(bookingId)return verifySceneAmendments(value,bookingId);
  if(checkSchedule){verifyOrderPage(value as {items:unknown[]},orderId,schedule);return value;}
  return verifyOrderRecord(value,orderId,recordId,idField);
 },[url,permission,orderId,recordId,idField,bookingId,checkSchedule]));
}
export function useRecord(embedded:boolean,selectedRecordId?:string){
 const read=()=>new URLSearchParams(location.hash.split('?')[1]).get('record')||'';
 const [record,set]=useState(read);
 useEffect(()=>{if(embedded)return;const changed=()=>set(read());window.addEventListener('hashchange',changed);return()=>window.removeEventListener('hashchange',changed);},[embedded]);
 return embedded?selectedRecordId||'':record;
}
export function Link({view,id,children,onOpenRecord}:{view:string;id:string;children:ReactNode;onOpenRecord?:(view:string,id:string)=>void}){
 if(!id)return null;
 if(onOpenRecord)return <button className="text-button" type="button" onClick={()=>onOpenRecord(view,id)}>{children}</button>;
 return <a href={href(view,id)}>{children}</a>;
}
export function Header({title,refresh,locked,embedded=false}:{title:string;refresh:()=>void;locked:boolean;embedded?:boolean}){
 return <header>{embedded?<h3>{title}</h3>:<h1>{title}</h1>}<button className="button" onClick={refresh} disabled={locked}>刷新</button></header>;
}
export function Blockers({items=[]}:{items?:(string|{code:string;message:string})[]}){
 return items.length?<ul className="scene-blockers">{items.map((v,i)=><li key={i}>{typeof v==='string'?nameOf(v):v.message||v.code}</li>)}</ul>:null;
}
export function Facts({items}:{items:[string,ReactNode][]}){
 return <dl className="scene-facts">{items.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}</dl>;
}
export type Work={locked:boolean;execute:Execute};
export function command(w:Work,path:string,label:string,body:Row,readPath:string,relatedReads?:string[]){
 if(!w.locked)return w.execute({path,label,body,readPath,fixedRead:true,relatedReads});
}
export type Option={value:string;label:string};
export type Field={key:string;label:string;type?:'time'|'integer'|'file'|'secret'|'check';options?:Option[];value?:string;optional?:boolean;purpose?:string};
export function Form({title,fields,submit,locked,children}:{title:string;fields:Field[]|((v:Record<string,string>)=>Field[]);submit:(v:Record<string,string>)=>unknown;locked:boolean;children?:ReactNode}){
 const [vals,set]=useState<Record<string,string>>({}),[error,failed]=useState<unknown>();
 const active=typeof fields==='function'?fields(vals):fields;
 function change(k:string,v:string){set(old=>({...old,[k]:v}));failed(undefined);}
 return <form className="scene-form" onSubmit={async e=>{e.preventDefault();if(locked)return;try{const v=Object.fromEntries(active.map(f=>[f.key,vals[f.key]??f.value??'']));if(active.some(f=>!f.optional&&!v[f.key].trim()))throw Error('请填写所有必需资料');if(active.some(f=>f.options&&v[f.key]&&!f.options.some(o=>o.value===v[f.key])))throw Error('所选来源已变化，请重新选择');await submit(v);}catch(err){failed(err);}}}>
 <fieldset disabled={locked}><legend>{title}</legend>{children}
 {active.map(f=>f.type==='file'?<FormFields key={f.key} fields={[{key:f.key,label:f.label,kind:'files',uploadFields:{purpose:f.purpose||'evidence'}}]} values={{[f.key]:vals[f.key]?[vals[f.key]]:[]}} setValues={v=>{const ids=v[f.key] as string[];change(f.key,ids.at(-1)||'');}} disabled={locked}/>:<label key={f.key} className={f.type==='check'&&!f.options?'checkbox-row':''}>{f.type==='check'&&!f.options?null:f.label}{f.type==='time'?'（上海时间）':''}{f.options?<select required={!f.optional} value={vals[f.key]??f.value??''} onChange={e=>change(f.key,e.target.value)}><option value="">{f.optional?'无':'请选择'}</option>{f.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:f.type==='check'?<><input required type="checkbox" checked={vals[f.key]==='yes'} onChange={e=>change(f.key,e.target.checked?'yes':'')}/><span>{f.label}</span></>:<input required={!f.optional} type={f.type==='time'?'datetime-local':f.type==='secret'?'password':f.type==='integer'?'number':'text'} step={f.type==='time'?0.001:f.type==='integer'?1:undefined} min={f.type==='integer'?0:undefined} autoComplete="off" value={vals[f.key]??f.value??''} onChange={e=>change(f.key,e.target.value)}/>}</label>)}
 {error?<ErrorNotice error={error}/>:null}<button className="button primary">{title}</button></fieldset></form>;
}
export const options=(codes:string[])=>codes.map(value=>({value,label:nameOf(value)}));
export const addr=(path:string,id:string,suffix?:string)=>itemPath(path,id)+(suffix?'/'+suffix:'');
export function CaseFacts({facts}:{facts:Row[]}){
 return <section><h3>履约事实与客户回应</h3>{!facts.length&&<p>暂无已记录事实。</p>}{facts.map(f=><details key={f.id}><summary>{nameOf(f.kind)} · 版本 {f.revision}</summary><Facts items={Object.entries(f.source||{}).filter(([k,v])=>typeof v==='string'||typeof v==='number'||['notice','readyEvidence','evidence','deferral'].includes(k)).map(([k,v])=>[factNames[k]||k,k.endsWith('At')?date(v):typeof v==='object'&&v?String((v as Row).id||'—'):String(v)])}/><FactEvidence fact={f}/><small>来源摘要 {f.sourceHash}</small></details>)}</section>;
}
function FactEvidence({fact}:{fact:Row}){
 const expected=fact.kind==='RESPONSIBILITY'?['evidence',...(fact.source?.kind==='CUSTOMER_DEFERRED_HANDOVER'?['readyEvidence']:[])]:['READY_NOTICE','CUSTOMER_DEFERRED'].includes(fact.kind)?['readyEvidence']:[];
 return <>{expected.map(key=>{
  const pin=fact.source?.[key],label=key==='readyEvidence'?'车辆备妥原件':'责任事实原件';
  return pin?.id&&pin.sha256?<ReceiptOriginal key={key+pin.id+pin.sha256} fileId={pin.id} fileHash={pin.sha256} label={label}/>:<p key={key} role="status">{label}来源待核对</p>;
 })}</>;
}
const factNames:Record<string,string>={startAt:'开始',endAt:'结束',notifiedAt:'通知时间',place:'交接地点',notice:'备妥通知',evidence:'依据原件',readyEvidence:'备妥依据',vehicleId:'实际车辆',offerId:'临代方案',kind:'责任',notificationId:'通知记录',title:'车型标准'};
