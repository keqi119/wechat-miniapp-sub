import {useEffect,useRef,useState} from 'react';
import {OwnerApiError,OwnerClient} from './client';
import {partnerDate,partnerMoney,partnerStatus,maskedSettlementAccount,settlementLabel,recoveryDetail,settlementProgress,type Settlement} from './partner-model';
import {PartnerStatementLine} from './PartnerStatementLine';
import './statement-progress.css';

type Props={api:OwnerClient;ownerId:string;onExpired:()=>void;isCurrent:()=>boolean};
const visible=(s:Settlement)=>['APPROVED','PAYMENT_RECORDED','PAID','OFFSET_REQUIRED','SETTLED','RECOVERED'].includes(s.status);
export function MonthlyStatements(props:Props){
 const [open,setOpen]=useState(false);
 return <div className="c04-disclosure">
  <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
   对账与付款进度<span aria-hidden="true">{open?'−':'＋'}</span>
  </button>
  {open&&<PartnerSettlements {...props}/>}
 </div>;
}

function endLabel(item:Settlement){
 const end=partnerDate(item.periodEnd);
 if(!settlementProgress(item)&&!recoveryDetail(item))return end+'（不含）';
 const ms=Date.parse(end+'T00:00:00Z');
 return Number.isFinite(ms)?new Date(ms-86400000).toISOString().slice(0,10):'待核对';
}

function Result({selected}:{selected:Settlement}){
 const p=settlementProgress(selected),r=recoveryDetail(selected);
 return <section className="partner-settlement-detail" aria-live="polite">
  <div className="c04-summary"><h3>{r?'调减明细':p?'付款明细':'结算明细'}</h3></div>
  {r&&<>
   <dl className="c04-paid">
    <div><dt>已核实返还</dt><dd>{partnerMoney(r.returnedFen)}</dd></div>
    <div><dt>已抵销</dt><dd>{partnerMoney(r.offsetFen)}</dd></div>
    <div><dt>待处理余额</dt><dd>{partnerMoney(r.outstandingFen)}</dd></div>
    {!!r.reviewFen&&<div className="c04-subtotal"><dt>其中待复核</dt><dd>{partnerMoney(r.reviewFen)}</dd></div>}
   </dl>
   <p className="fineprint">返还和抵销分别列示，原付款记录保留。{r.reviewFen?'待复核款项尚未扣减。':''}</p>
  </>}
  {p&&<dl className="c04-paid">
   <div><dt>已核实付款</dt><dd>{partnerMoney(p.paidFen)}</dd></div>
   {!!p.offsetFen&&<div><dt>已抵销</dt><dd>{partnerMoney(p.offsetFen)}</dd></div>}
   <div><dt>待付余额</dt><dd>{partnerMoney(p.unpaidFen)}</dd></div>
   {!!p.pendingOffsetFen&&<div className="c04-subtotal"><dt>其中抵销待复核</dt><dd>{partnerMoney(p.pendingOffsetFen)}</dd></div>}
   {p.inFlightFen>0&&<div className="c04-subtotal"><dt>其中处理中</dt><dd>{partnerMoney(p.inFlightFen)}</dd></div>}
  </dl>}
  {!!p?.pendingOffsetFen&&<p className="fineprint">抵销待复核金额已包含在待付余额内。</p>}
  {!!p?.inFlightFen&&<p className="fineprint">处理中金额已包含在待付余额内，回单复核通过后计入已付。</p>}
  {p?.phase==='PARTIAL'&&p.currentState==='CONFIRMED_FAILED'&&<p>最近一笔付款失败，待重新安排。</p>}
  {!!selected.lines?.length&&<div className="c04-vehicles">
   {selected.lines.some(l=>l.summary)&&<h4>逐车明细{selected.lines.length>1&&<span>点击车牌展开或收起</span>}</h4>}
   {selected.lines.map(line=><PartnerStatementLine key={line.id} line={line} single={selected.lines?.length===1}/>)}
  </div>}
  {!r&&selected.account&&<p className="fineprint">收款信息　{[selected.account.accountName,selected.account.bankName,maskedSettlementAccount(selected.account)].filter(Boolean).join(' · ')}</p>}
  {selected.feedback?.map(f=><p className="partner-note" key={f.id}>{partnerStatus(f.status)}　{f.message}{f.resolution&&'　答复 '+f.resolution}</p>)}
 </section>;
}

export function PartnerSettlements({api,ownerId,onExpired,isCurrent}:Props){
 const [items,setItems]=useState<Settlement[]>([]),[selected,setSelected]=useState<Settlement|null>(null);
 const [error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
 const epoch=useRef(0),locked=useRef(false);
 function fail(e:unknown){
  if(e instanceof OwnerApiError&&[401,403].includes(e.status)){
   setItems([]);setSelected(null);
   if(e.status===401){onExpired();return;}
  }
  setError(e instanceof Error?e.message:'读取结算失败，请重试。');
 }
 useEffect(()=>{
  const ticket=++epoch.current;
  setItems([]);setSelected(null);setError('');setLoading(true);locked.current=false;setBusy(false);
  void api.request<Settlement[]>('/owners/'+ownerId+'/settlements').then(value=>{
   if(ticket===epoch.current&&isCurrent())setItems(value.filter(visible));
  }).catch(e=>{if(ticket===epoch.current&&isCurrent())fail(e);})
   .finally(()=>{if(ticket===epoch.current)setLoading(false);});
  return()=>{epoch.current++;};
 },[api,ownerId,refresh]);
 async function open(id:string){
  if(locked.current)return;
  locked.current=true;setBusy(true);setError('');setSelected(null);
  const ticket=epoch.current;
  try{
   const detail=await api.request<Settlement>('/owners/'+ownerId+'/settlements/'+id);
   if(ticket===epoch.current&&isCurrent()){
    if(detail.id!==id||!visible(detail))throw Error('结算记录已变化，请重新读取。');
    setItems(rows=>rows.map(r=>r.id===id?detail:r));setSelected(detail);
   }
  }catch(e){if(ticket===epoch.current&&isCurrent())fail(e);}
  finally{if(ticket===epoch.current){locked.current=false;setBusy(false);}}
 }
 return <section className="c04-statements">
  <h2>对账结算</h2>
  <p className="fineprint">点击任一期，查看已复核的结算明细与最新付款进度。</p>
  {error&&<p className="partner-error" role="alert">{error}<button type="button" className="text-button" onClick={()=>setRefresh(v=>v+1)}>重新读取结算</button></p>}
  {loading?<p role="status">正在读取结算…</p>:!items.length&&!error?<p className="empty">暂无已复核的结算单。</p>:
   items.map(item=><div className="c04-item" key={item.id}>
    <button type="button" aria-expanded={selected?.id===item.id} disabled={busy} onClick={()=>void open(item.id)}>
     <span className="c04-period-label">
      <small>{partnerDate(item.periodStart)} 至 {endLabel(item)}</small>
      {item.explanation&&<b>{item.explanation}</b>}
     </span>
     <strong>{partnerMoney(item.payableAmount)}</strong><span>{settlementLabel(item)}</span>
    </button>
    {selected?.id===item.id&&<Result selected={selected}/>}
   </div>)}
 </section>;
}
