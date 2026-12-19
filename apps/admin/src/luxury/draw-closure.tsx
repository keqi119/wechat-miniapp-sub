import {useCallback,useRef,useState} from 'react';
import {api,ApiError,can,money} from '../core';
import {ErrorNotice} from '../ui';
import {settlementRight} from './scene-models';
import {useRead} from './workspace';

const reasons={
 UNPAID:'仍有应付账款，请核对账单。',
 REFUND_PENDING:'退款尚未全部到账，请核对本单及此前退款。',
 DEPOSIT_PENDING:'仍有履约保证金待处理。',
 CASH_REVIEW:'请复核收付款凭据及冲抵记录。',
 PAYMENT_PENDING:'支付处理中，请等待回执。',
 CHANGE_PENDING:'换车、配车或车源锁定尚未结束。',
 METER_PENDING:'请先完成订阅月里程结算，核对超里程账单及收款。',
 METER_CHANGED:'分段读数、已结算里程或超里程账单不一致，请核对原始交接记录。',
 SERVICE_PENDING:'仍有服务请求或预留权益待处理。',
 CLAIM_PENDING:'仍有费用核定或赔付待处理。',
 RETENTION_PENDING:'原车留用记录待签署或结算。',
 ROTATION_PENDING:'轮换交还时间及责任待核对。'
} as const;
type Meter={periodId:string;revision:number;usedKm:number;allowanceKm:number;excessFen:number};
type Closure={orderId:string;revision:number;sourceHash:string;status:'READY'|'WAITING'|'COMPLETED';
 blockers:(keyof typeof reasons)[];canFinalize:boolean;pendingMonth?:number;meterReview?:Meter};
type Confirm={revision:number;sourceHash:string;confirmed:true;idempotencyKey:string};
function verify(c:Closure,id:string){
 if(!c||c.orderId!==id||!Number.isSafeInteger(c.revision)||c.revision<0||
    !/^[a-f0-9]{64}$/.test(c.sourceHash)||!['WAITING','READY','COMPLETED'].includes(c.status)||
    c.pendingMonth!==undefined&&(!Number.isSafeInteger(c.pendingMonth)||c.pendingMonth<1||c.pendingMonth>12)||
    !Array.isArray(c.blockers)||c.blockers.some(b=>!Object.hasOwn(reasons,b))||
    (c.status==='WAITING')!==(c.blockers.length>0)||typeof c.canFinalize!=='boolean'||c.canFinalize&&c.status!=='READY')
  throw Error('结清依据不完整，请刷新结算后核对。');
 const m=c.meterReview;
 if(m!==undefined&&(!m||!c.pendingMonth||!c.blockers.includes('METER_PENDING')||
    typeof m.periodId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(m.periodId)||
    [m.revision,m.usedKm,m.allowanceKm,m.excessFen].some(n=>!Number.isSafeInteger(n)||n<0)||
    m.usedKm<=m.allowanceKm&&m.excessFen!==0))
  throw Error('末月里程依据不完整，请核对实际交还记录。');
 return c;
}
type Props={orderId:string;path:string;cashPending:boolean;refresh:()=>void;onClosed?:()=>void};
function FinalMeter({m,refresh}:{m:Meter;refresh:()=>void}){
 const [confirm,check]=useState(false),[error,fail]=useState<unknown>(),[pending,retry]=useState<string>();
 const [busy,wait]=useState(false),lock=useRef(false);
 const staff=api.session?.user;
 if(!settlementRight(staff,true)||!can(staff?.permissions??[],'usage-periods.write'))return null;
 async function settle(){
  if(!confirm||lock.current||error&&!pending)return;
  const key=pending??crypto.randomUUID();
  lock.current=true;wait(true);fail(undefined);
  try{
   const r=await api.request<{id:string;usedKm:number;baseUsedKm:number;excessAmount:number}>(
    '/admin/usage-periods/'+encodeURIComponent(m.periodId)+'/settle',
    {permission:'usage-periods.write',method:'POST',body:{revision:m.revision,idempotencyKey:key}});
   if(r.id!==m.periodId||r.usedKm!==m.usedKm||r.baseUsedKm!==Math.min(m.usedKm,m.allowanceKm)||r.excessAmount!==m.excessFen)
    throw Error('本月结算结果已更新，请刷新后核对账单。');
  }catch(e){
   retry(e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500)?key:undefined);
   fail(e);lock.current=false;wait(false);return;
  }
  refresh();
 }
 return <div className="dm-command">
  <span>实际行驶 {m.usedKm.toLocaleString('zh-CN')} 公里　可用额度 {m.allowanceKm.toLocaleString('zh-CN')} 公里</span>
  <strong>预计超里程费 {money(m.excessFen)}</strong>
  <label><input type="checkbox" checked={confirm} disabled={busy||!!error} onChange={e=>check(e.target.checked)}/>
   已核对末月交还读数和额度。超出额度时生成待审核账单。</label>
  <button type="button" className="button" disabled={busy||!confirm||!!error} onClick={settle}>结算末月里程</button>
  {!!error&&<ErrorNotice error={error} retry={refresh}/>}
  {pending&&<button type="button" className="button" disabled={busy} onClick={settle}>重试原里程结算</button>}
 </div>;
}
function Decision({c,path,refresh,onClosed,cashPending}:Props&{c:Closure}){
 const [confirm,check]=useState(false),[pending,retry]=useState<Confirm>(),[error,fail]=useState<unknown>();
 const [busy,wait]=useState(false),lock=useRef(false);
 const writable=c.canFinalize&&settlementRight(api.session?.user,true);
 async function send(){
  if(!confirm||!writable||cashPending||lock.current||error&&!pending)return;
  const body:Confirm=pending??{confirmed:true,revision:c.revision,sourceHash:c.sourceHash,idempotencyKey:crypto.randomUUID()};
  lock.current=true;wait(true);fail(undefined);
  try{
   const next=verify(await api.request<Closure>(path,{permission:'luxury-settlements.write',method:'POST',body}),c.orderId);
   if(next.status!=='COMPLETED'||next.revision!==c.revision+1)throw Error('本单已更新，请刷新结算后核对。');
  }catch(e){
   retry(e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500)?body:undefined);
   fail(e);lock.current=false;wait(false);return;
  }
  refresh();onClosed?.();
 }
 if(c.status==='WAITING')return <div className="dm-closure">
  <strong>结清前待处理</strong>
  <div>{c.blockers.filter(b=>b!=='DEPOSIT_PENDING'||!c.blockers.includes('REFUND_PENDING'))
   .map(b=><div key={b}>{b.startsWith('METER_')&&c.pendingMonth?'第 '+c.pendingMonth+' 个订阅月 · ':''}{reasons[b]}</div>)}</div>
  {c.meterReview&&<FinalMeter key={c.meterReview.periodId+'-'+c.meterReview.revision} m={c.meterReview} refresh={refresh}/>}
 </div>;
 if(cashPending)return <p className="dm-alert">收付款已更新，请刷新结算后核对。</p>;
 if(c.status==='COMPLETED')return <div role="status" className="dm-closure done">
  <strong>订单已结清</strong><span>收付记录和原结算明细已保留。</span>
 </div>;
 if(!writable)return <p>本单已核对完毕，等待有权限的财务人员确认结清。</p>;
 return <>
  <div className="dm-command dm-finalize">
   <label><input type="checkbox" checked={confirm} disabled={busy||!!error} onChange={e=>check(e.target.checked)}/>
    已核对实际收车、账单和全部退款。结清后订单将完成。</label>
   <button type="button" className="button primary" disabled={busy||!confirm||!!error} onClick={send}>确认结清订单</button>
  </div>
  {!!error&&<ErrorNotice error={error} retry={refresh}/>}
  {pending&&<button type="button" className="button" disabled={busy} onClick={send}>重试原结清请求</button>}
 </>;
}
export function DrawClosure(props:Props){
 const {orderId,path}=props;
 const read=useRead(useCallback(async(signal?:AbortSignal)=>verify(await api.request<Closure>(path,
  {signal,permission:'luxury-settlements.read'}),orderId),[orderId,path]));
 if(read.error)return <ErrorNotice error={read.error} retry={props.refresh}/>;
 return read.value?<Decision key={read.value.sourceHash} c={read.value} {...props}/>:<p role="status">正在核对收付与交还记录…</p>;
}
