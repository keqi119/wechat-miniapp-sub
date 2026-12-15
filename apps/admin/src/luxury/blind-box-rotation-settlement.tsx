import {useCallback,useRef,useState} from 'react';
import {api,can,money} from '../core';
import {FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {beijingField,beijingInstant,type Custody} from './blind-box-custody-model';

const reasons={UNVERIFIED:'未能核实',NO_STOCK:'无合格车',ENTRY_OUTAGE:'入口或系统故障',CANNOT_RECEIVE:'供方无法接车',SUPPLIER:'其他供方原因',
 SETTLED:'同一时段已结清',CUSTOMER:'供方可履约，客户未按时还车'};
type Block={key:number;kind:keyof typeof reasons;startsAt:string;endsAt:string;reason:string;evidenceFileId:string};
type Assessment={
 custodyId:string;vin:string;returnedAt:string;sourceHash:string;settled:boolean;billId:string|null;amountFen:number;dailyFen:number;
 exclusions?:{startsAt:string;endsAt:string;kind:Exclude<keyof typeof reasons,'CUSTOMER'>}[];
 notices:{receivedAt:string;deadlineAt:string;exchangeAt:string;timely:boolean}[];
 events:{dueAt:number;endAt:number;attributableMinutes:number;excludedMinutes:number;graceMinutes:number;billableMinutes:number;amountFen:number}[];
};
const when=(v:string|number)=>beijingField(new Date(v).toISOString()).slice(0,19).replace('T',' ');
const min=(n:number)=>Number(n.toFixed(3));
export function lateCustody(c:Custody){
 return !!c.noticeDueAt&&!!c.returnedAt&&Date.parse(c.returnedAt)>Date.parse(c.rotationDueAt);
}
function periodsValid(a:Assessment,c:Custody){
 const returned=Date.parse(c.returnedAt!);
 let from=Date.parse(c.rotationDueAt);
 if(!Number.isFinite(from)||!Number.isFinite(returned)||a.events.some(e=>{
  const invalid=!(e.dueAt>=from&&e.endAt>e.dueAt&&e.endAt<=returned&&[e.attributableMinutes,e.excludedMinutes,e.graceMinutes,
   e.billableMinutes].every(n=>Number.isFinite(n)&&n>=0)&&Number.isSafeInteger(e.amountFen)&&e.amountFen>=0&&
   Math.abs(e.attributableMinutes+e.excludedMinutes-(e.endAt-e.dueAt)/60000)<1e-6&&
   e.graceMinutes===Math.min(e.attributableMinutes,60)&&Math.abs(e.billableMinutes+e.graceMinutes-e.attributableMinutes)<1e-6&&
   (e.attributableMinutes===0||a.notices.some(n=>n.timely&&Date.parse(n.deadlineAt)===e.dueAt)));
  from=e.endAt;
  return invalid;
 }))return false;
 return a.exclusions===undefined||Array.isArray(a.exclusions)&&a.exclusions.every(x=>Object.hasOwn(reasons,x.kind)&&String(x.kind)!=='CUSTOMER'&&
  Date.parse(x.startsAt)<Date.parse(x.endsAt)&&a.events.some(e=>Date.parse(x.startsAt)>=e.dueAt&&Date.parse(x.endsAt)<=e.endAt));
}
function checked(a:Assessment,c:Custody){
 if(a.custodyId!==c.id||a.vin!==c.vin||a.returnedAt!==c.returnedAt||a.dailyFen!==99900||!Array.isArray(a.events)||!Array.isArray(a.notices)||!periodsValid(a,c)||
  !Number.isSafeInteger(a.amountFen)||a.amountFen<0||a.events.reduce((s,e)=>s+e.amountFen,0)!==a.amountFen||!/^[a-f0-9]{64}$/.test(a.sourceHash)){
  throw Error('交还或金额与本车不符，请刷新实车记录');
 }
 return a;
}

export function RotationSettlement({row,path,write,close}:{row:Custody;path:string;write:boolean;close:()=>void}){
 const route=path+'/custodies/'+encodeURIComponent(row.id)+'/rotation-settlement';
 const load=useCallback(async(signal?:AbortSignal)=>checked(await api.request<Assessment>(route,{signal,permission:'luxury.read'}),row),[route,row]);
 const read=useRead(load);
 const [result,setResult]=useState<Assessment>(),[blocks,setBlocks]=useState<Block[]>([]);
 const [error,setError]=useState<unknown>(),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
 const key=useRef(0),pending=useRef(false);
 const permissions=api.session?.user.permissions??[];
 const editable=write&&can(permissions,'bills.write')&&can(permissions,'files.write');
 const sheet=result??read.value;
 function edit(fn:(prev:Block[])=>Block[]){
  if(pending.current)return;
  setResult(undefined);setConfirm(false);setError(undefined);setBlocks(fn);
 }
 function change(id:number,patch:Partial<Block>){
  edit(items=>items.map(b=>b.key===id?{...b,...patch}:b));
 }
 function add(start:number,end:number){
  const id=++key.current;
  edit(items=>[...items,{key:id,startsAt:beijingField(new Date(start).toISOString()),endsAt:beijingField(new Date(end).toISOString()),
   kind:'UNVERIFIED',reason:'',evidenceFileId:''}]);
 }
 async function submit(commit:boolean){
  if(pending.current||!editable||!sheet||sheet.settled||commit&&(!result||!confirm))return;
  pending.current=true;setBusy(true);setError(undefined);
  try{
   const intervals=blocks.map(b=>({startsAt:beijingInstant(b.startsAt),endsAt:beijingInstant(b.endsAt),reason:b.reason.trim(),kind:b.kind,evidenceFileId:b.evidenceFileId}));
   if(intervals.some(b=>!b.reason||!b.evidenceFileId||b.startsAt>=b.endsAt))throw Error('请核对每一行的起止时间、核验说明和凭据');
   const payload=commit?{intervals,confirmed:true,sourceHash:sheet.sourceHash}:{intervals};
   const outcome=checked(await api.request<Assessment>(route+(commit?'/settle':'/preview'),{method:'POST',permission:'bills.write',body:payload}),row);
   if(outcome.settled!==commit||commit&&outcome.sourceHash!==sheet.sourceHash)throw Error('核算依据已更新，请刷新核对');
   setResult(outcome);
  }catch(e){setError(e);setResult(undefined);}
  finally{setConfirm(false);pending.current=false;setBusy(false);}
 }
 return <section className="blind-b08" aria-label="轮换超期核算">
  <header><strong>轮换超期核算 · {row.vin}</strong><span>北京时间 · 999 元 / 日</span>
   <button type="button" className="button" disabled={busy} onClick={close}>收起</button></header>
  {read.error?<ErrorNotice error={read.error} retry={read.retry}/>:!sheet?<small>正在核对交还和通知记录…</small>:!sheet.events.length?
   <small>无须核算。实际归还未超过适用的轮换或留用期限。</small>:<>
   <div className="b08-schedule">
    {sheet.notices.map((n,i)=><div key={i}>
     <span>{n.timely?'通知已提前送达（至少 72 小时）':'未满足通知或交接要求'}</span>
     <span>送达 {when(n.receivedAt)}</span><span>约定交接 {when(n.exchangeAt)}</span>
    </div>)}
    <div><span>实际收车</span><span>{when(sheet.returnedAt)}</span></div>
   </div>
   {!sheet.notices.some(n=>n.timely)&&<small>无符合提前 72 小时要求的送达记录，本次不向客户计费。</small>}
   {sheet.events.map(e=><div className="b08-event" key={e.dueAt}>
    <span className="b08-range">截止后占用 · <time>{when(e.dueAt)}</time> 至 <time>{when(e.endAt)}</time></span>
    <span>排除 {min(e.excludedMinutes)} 分钟</span><span>可归责 {min(e.attributableMinutes)} 分钟</span>
    <span>宽限 {min(e.graceMinutes)} 分钟</span><strong>计费 {min(e.billableMinutes)} 分钟</strong>
    {editable&&!sheet.settled&&<button type="button" className="button" disabled={busy||blocks.length>=100} onClick={()=>add(e.dueAt,e.endAt)}>添加时段</button>}
   </div>)}
   {!!sheet.exclusions?.length&&<div className="b08-excluded">
    <strong>免计时段</strong>
    {sheet.exclusions.map((x,i)=><div key={i}><span>{reasons[x.kind]}</span><span><time>{when(x.startsAt)}</time> 至 <time>{when(x.endsAt)}</time></span></div>)}
    {sheet.exclusions.length>1&&<small>同一时段只排除一次。</small>}
   </div>}
   {sheet.settled?<div className="b08-final"><span>{sheet.billId?'已出账':'已核定免收'}</span><strong>{money(sheet.amountFen)}</strong></div>:!editable?
    <small>尚未核定。需要具备豪车、账单和凭据上传权限的人员办理。</small>:<>
    <small>只核算有凭据的客户责任时段。重叠时先排除无车、故障、无法接车及已结清时段。每次连续超期只扣一次 60 分钟宽限。</small>
    {blocks.map(b=><fieldset key={b.key} disabled={busy} className="b08-interval">
     <label>时段性质<select value={b.kind} onChange={e=>change(b.key,{kind:e.target.value as Block['kind']})}>
      {Object.entries(reasons).map(([k,title])=><option value={k} key={k}>{title}</option>)}</select></label>
     <label>开始<input type="datetime-local" step="any" value={b.startsAt} onChange={e=>change(b.key,{startsAt:e.target.value})}/></label>
     <label>结束<input type="datetime-local" step="any" value={b.endsAt} onChange={e=>change(b.key,{endsAt:e.target.value})}/></label>
     <label>核验说明<input maxLength={500} value={b.reason} onChange={e=>change(b.key,{reason:e.target.value})}/></label>
     <FormFields fields={[{key:'proof',kind:'files',label:'时段凭据',required:true,downloadAllowed:can(permissions,'files.read'),uploadFields:{purpose:'evidence'}}]}
      values={{proof:b.evidenceFileId?[b.evidenceFileId]:[]}} setValues={v=>change(b.key,{evidenceFileId:(v.proof as string[]).at(-1)??''})} disabled={busy}/>
     <button type="button" className="button" onClick={()=>edit(items=>items.filter(x=>x.key!==b.key))}>移除</button>
    </fieldset>)}
    {!!error&&<ErrorNotice error={error}/>}
    <div className="b08-total">
     <button type="button" className="button" disabled={busy||blocks.some(b=>!b.evidenceFileId||!b.reason.trim())} onClick={()=>void submit(false)}>试算超期费</button>
     {result&&<><strong>应收 {money(result.amountFen)}</strong>
      <label><input type="checkbox" disabled={busy} checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>已核对送达、可用车源、抽卡入口、交接及归责凭据，无重复收费</label>
      <button type="button" className="button primary" disabled={busy||!confirm} onClick={()=>void submit(true)}>{result.amountFen?'确认出账':'确认免收'}</button></>}
     {!blocks.length&&!result&&<small>未登记客户责任时段，仅可核定免收。</small>}
    </div>
   </>}
  </>}
 </section>;
}
