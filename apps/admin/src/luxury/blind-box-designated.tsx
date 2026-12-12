import {useEffect,useRef,useState} from 'react';
import {verifyDesignation,type Designation} from './blind-box-designation-requests';
import {api,ApiError,can,money} from '../core';
import {FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {beijingField,beijingInstant,type Custody} from './blind-box-custody-model';
import {designatedPeriod,designatedQuery,readDesignatedOptions,readDesignatedPreview,type DesignatedOptions,type DesignatedPreview} from './blind-box-designated-model';

const when=(instant:string)=>beijingField(instant).slice(0,16).replace('T',' ');
function Preview({result}:{result:DesignatedPreview}){
 const {quote:q,target,returnPlan:back}=result;
 return <section className="blind-designated-summary" aria-label="指定换用试算结果">
  <header><strong>预计合计 {money(q.totalFen)}</strong><span>核验于 {when(result.checkedAt)} · 未锁车，不可付款</span></header>
  <p>指定费 {money(q.dailyDesignatedFen)} × {q.chargeDays} 天 = {money(q.designatedFeeFen)}　换出及换回服务费 {money(q.serviceFeeFen)}　运输费 {money(q.transportFen)}</p>
  <p>{target.label} · {target.year} 款　{target.lessorName}　{target.requiresB03?'跨出租方，需另办 B03':'同一出租方'}</p>
  <p>{back.kind==='END_SEGMENT'?'换用结束时本段结束，直接交还。':
   (back.kind==='ORIGINAL_MODEL'?'返程有原车型车源':'返程可在原套餐内重新抽取，覆盖 '+back.modelCount+' 个车型')+' · '+when(back.startsAt!)+' 至 '+when(back.endsAt!)+'，仅核验供给。'}</p>
 </section>;
}
export function DesignatedPrecheck({row,path,close,request,reload}:{row:Custody;path:string;close:()=>void;request?:Designation;reload?:()=>void}){
 const [start,setStart]=useState(request?beijingField(request.startsAt):''),[days,setDays]=useState(request?String(request.days):'3');
 const [options,setOptions]=useState<DesignatedOptions>(),[selection,setSelection]=useState('');
 const [region,setRegion]=useState('INSIDE_OUTER_RING'),[meters,setMeters]=useState('0'),[proof,setProof]=useState('');
 const [result,setResult]=useState<DesignatedPreview>(),[error,setError]=useState<unknown>();
 const [until,setUntil]=useState(''),retry=useRef({signature:'',key:''});
 const pending=useRef(false),[busy,setBusy]=useState(false);
 const uploadScope=useRef(0),currentUpload=uploadScope.current;
 function clearProof(){uploadScope.current++;setProof('');}
 const permissions=api.session?.user.permissions??[];
 const canUpload=can(permissions,'files.write'),item=options?.items.find(v=>v.availabilityHash===selection);
 function invalidate(resetDates=false){
  setError(undefined);setResult(undefined);
  if(resetDates){setOptions(undefined);setSelection('');clearProof();}
 }
 async function read(preview:boolean){
  if(pending.current||!can(permissions,'luxury.read'))return;
  pending.current=true;setBusy(true);invalidate(!preview);
  try{
   const period=designatedPeriod(row,start,days);
   const endpoint=path+'/custodies/'+encodeURIComponent(row.id)+'/designated-';
   if(!preview){
    const params=new URLSearchParams({startsAt:period.startsAt,days:String(period.days)});
    const value=await api.request(endpoint+'options?'+params,{permission:'luxury.read'});
    const available=readDesignatedOptions(value,row,period);
    if(request){
     const match=available.items.find(v=>v.modelId===request.modelId&&v.year===request.year);
     if(!match)throw Error('客户指定的车型或返程车源已不可用，请重新核对或填写无法安排的原因。');
     setOptions({...available,items:[match]});setSelection(match.availabilityHash);
    }else setOptions(available);
   }else{
    if(!item)throw Error('请选择本次核验的车型。');
    const params=designatedQuery(period,item,region,meters,proof);
    const value=await api.request(endpoint+'preview?'+params,{permission:'luxury.read'});
    const checked=readDesignatedPreview(value,row,period,item);
    setResult(checked);
    setUntil(beijingField(new Date(Math.min(Date.now()+30*60000,Date.parse(checked.startsAt))).toISOString()).slice(0,16));
   }
  }catch(e){
   if(e instanceof ApiError&&e.code==='BLIND_BOX_DESIGNATED_STOCK_CHANGED')invalidate(true);
   setError(e);
  }finally{pending.current=false;setBusy(false);}
 }
 const expiry=until?beijingInstant(until):null;
 const ready=!!expiry&&Date.parse(expiry)>Date.now()&&!!result&&Date.parse(expiry)<=Date.parse(result.startsAt);
 async function hold(){
  if(pending.current||!request||!reload||!result||!item||!can(permissions,'luxury.write')||!ready||!expiry)return;
  pending.current=true;setBusy(true);setError(undefined);
  try{
   if(Date.parse(expiry)<=Date.now())throw Error('预留截止时间已过，请重新选择。');
   const body={revision:request.revision,availabilityHash:item.availabilityHash,previewHash:result.sourceHash,region,
    distanceMeters:Number(meters),distanceEvidenceId:proof,expiresAt:expiry};
   const signature=JSON.stringify(body);
   if(retry.current.signature!==signature)retry.current={signature,key:crypto.randomUUID()};
   const response=await api.request<Designation>(path+'/designations/'+encodeURIComponent(request.id)+'/offer',{
    permission:'luxury.write',method:'POST',body:{...body,idempotencyKey:retry.current.key}});
   const held=verifyDesignation(response,request.orderId);
   if(held.id!==request.id||held.modelId!==request.modelId||held.offer?.totalFen!==result.quote.totalFen||
     held.offer?.expiresAt!==expiry)throw Error('操作结果与本次申请不一致，请刷新订单核对。');
   reload();
  }catch(e){setError(e);}
  finally{pending.current=false;setBusy(false);}
 }
 useEffect(()=>{if(request)void read(false);},[request]);
 if(!can(permissions,'luxury.read'))return null;
 return <section className="blind-designated" aria-label="指定换用预核验">
  <header><strong>指定换用 · B04 A　{row.vin}</strong><span>可跨包，未锁车，不发起签署或收款。</span>
   <button className="text-button" type="button" onClick={close}>收起核验</button></header>
  <form onSubmit={e=>{e.preventDefault();void read(false);}}><fieldset disabled={busy}>
   <label>换出时间（北京时间）<input required readOnly={!!request} type="datetime-local" step="any" value={start} max={beijingField(row.segmentEndAt)}
    onChange={e=>{setStart(e.target.value);invalidate(true);}}/></label>
   <label>换用天数<input readOnly={!!request} type="number" required min={3} max={14} step={1} value={days} onChange={e=>{setDays(e.target.value);invalidate(true);}}/></label>
   <button className="button" disabled={!start||!days}>核对往返车源</button>
   <small>3 至 14 个完整用车日，本段截至 {when(row.segmentEndAt)}</small>
  </fieldset></form>
  {options&&(!options.items.length?<p role="status">所选档期暂无完整往返车源，或签约套餐未开放指定车型。请核对换用范围和时间。</p>:
   <form onSubmit={e=>{e.preventDefault();void read(true);}}><fieldset disabled={busy}>
    <label>可指定车型<select disabled={!!request} value={selection} required onChange={e=>{setSelection(e.target.value);clearProof();invalidate();}}>
     <option value="">请选择</option>{options.items.map(v=><option key={v.availabilityHash} value={v.availabilityHash}>{v.label} · {v.year} 款</option>)}
    </select></label>
    <label>交接区域<select value={region} onChange={e=>{setRegion(e.target.value);setMeters(e.target.value==='INSIDE_OUTER_RING'?'0':'');clearProof();invalidate();}}>
     <option value="INSIDE_OUTER_RING">上海外环内</option><option value="OUTSIDE_OUTER_RING">上海外环外</option>
    </select></label>
    <label>核定单程运距（米）<input type="number" required min={region==='OUTSIDE_OUTER_RING'?1:0} step={1} value={meters}
     onChange={e=>{setMeters(e.target.value);invalidate();}}/></label>
    {canUpload?<FormFields key={selection+region} fields={[{key:'proof',kind:'files',label:'本次运距依据',required:true,downloadAllowed:can(permissions,'files.read'),uploadFields:{purpose:'evidence'}}]}
     values={{proof:proof?[proof]:[]}} setValues={v=>{if(uploadScope.current!==currentUpload)return;setProof((v.proof as string[]).at(-1)??'');invalidate();}} disabled={busy||!item}/>:<small>费用核验需由有凭据上传权限的经办人提供运距依据。</small>}
    <button className="button primary" disabled={!canUpload||!proof||!item}>核验费用与返程</button>
   </fieldset></form>)}
  {busy?<p role="status">正在核对往返供给…</p>:null}
  {error!=null?<ErrorNotice error={error}/>:null}
  {result?<Preview result={result}/>:null}
  {request&&result&&reload&&can(permissions,'luxury.write')&&<form className="blind-application-line" onSubmit={e=>{e.preventDefault();void hold();}}>
   <label>预留截止（北京时间）<input type="datetime-local" required step={60} disabled={busy} value={until}
    max={beijingField(result.startsAt)} onChange={e=>setUntil(e.target.value)}/></label>
   <button className="button primary" disabled={!ready||busy}>预留车源并展示费用</button>
   <small>{ready?(result.returnPlan.kind==='END_SEGMENT'?'仅预留换出车':'同时预留换出和返程车源')+'，到期自动释放。':'截止时间须晚于当前时间，且不晚于换出时间。'}</small>
  </form>}
 </section>;
}
