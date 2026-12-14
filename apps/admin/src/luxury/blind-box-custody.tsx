import {useCallback,useRef,useState} from 'react';
import {api,ApiError} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {beijingField,beijingInstant,rotationNoticeLabel,type Custody} from './blind-box-custody-model';
import './blind-box-custody.css';
import {SegmentCalendar} from './segment-calendar';
import {PhysicalHandovers,type ConfirmedCar} from './blind-box-handover';
import {DrawStay} from './draw-stay';
import {OfferRetention,RetentionOffers} from './blind-box-retention';
import {lateCustody,RotationSettlement} from './blind-box-rotation-settlement';
import {DesignationRequests} from './blind-box-designation-requests';
import {DesignatedPrecheck} from './blind-box-designated';

const time=(stamp:string)=>beijingField(stamp).slice(0,19).replace('T',' ');
const statusNames:Record<string,string>={READY:'待抽取',DRAWN:'已抽取',CONFIRMED:'已确认车辆',CANCELLED:'已取消'};
type Quote={custodyId:string;vin:string;status:'ESTIMATE';estimatedMinutes:number;estimatedRetentionFen:number;message:string};

function CustodyActions({row,path,write,refresh}:{row:Custody;path:string;write:boolean;refresh:()=>void}){
 const [mode,show]=useState<'rotation'|'quote'|null>(null);
 const [start,setStart]=useState(beijingField(row.rotationDueAt)),[end,setEnd]=useState(''),[location,setLocation]=useState('');
 const [quote,setQuote]=useState<Quote>(),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false);
 const pending=useRef(false);
 const change=(next:'rotation'|'quote')=>{
  show(mode===next?null:next);setError(undefined);setQuote(undefined);
  setStart(beijingField(next==='rotation'&&row.rotation?row.rotation.exchangeAt:row.rotationDueAt));
  if(next==='rotation')setLocation(row.rotation?.handoverLocation??'');
 };
 async function submit(){
  if(pending.current||!mode)return;
  pending.current=true;setBusy(true);setError(undefined);setQuote(undefined);
  try{
   const startsAt=beijingInstant(start);
   if(mode==='rotation'){
    await api.request(path+'/rotations',{method:'POST',permission:'luxury.write',body:{custodyId:row.id,exchangeAt:startsAt,handoverLocation:location.trim(),
     ...(row.rotation?{expectedRevision:row.rotation.revision}:{})}});
    refresh();
   }else{
    const qs=new URLSearchParams({startsAt,endsAt:beijingInstant(end)});
    const value=await api.request<Quote>(path+'/custodies/'+encodeURIComponent(row.id)+'/retention-preview?'+qs,{permission:'luxury.read'});
    if(value.custodyId!==row.id||value.vin!==row.vin||value.status!=='ESTIMATE')throw Error('试算结果与当前车辆不一致，请重新读取');
    setQuote(value);
   }
  }catch(err){setError(err);}finally{pending.current=false;setBusy(false);}
 }
 if(!row.noticeDueAt||row.returnedAt||Date.now()>=Date.parse(row.segmentEndAt))return null;
 return <div className="blind-custody-actions">
  <div className="actions">{write&&(!row.rotation||row.rotation.status==='READY')&&<button type="button" className="button" aria-expanded={mode==='rotation'} disabled={busy} onClick={()=>change('rotation')}>{row.rotation?'调整交接安排':'安排轮换'}</button>}
   <button type="button" className="button" aria-expanded={mode==='quote'} disabled={busy} onClick={()=>change('quote')}>留用试算</button></div>
  {mode&&<form onSubmit={e=>{e.preventDefault();void submit();}}><fieldset disabled={busy}>
   <label>{mode==='quote'?'留用开始':'交接时间'}<input required type="datetime-local" step="any" value={start}
    onChange={e=>{setStart(e.target.value);setQuote(undefined);}}/></label>
   {mode==='rotation'?<label>交接地点<input required maxLength={300} value={location} onChange={e=>setLocation(e.target.value)}/></label>:
    <label>留用结束<input required type="datetime-local" step="any" max={beijingField(row.segmentEndAt)} value={end} onChange={e=>{setEnd(e.target.value);setQuote(undefined);}}/></label>}
   <button className="button" disabled={busy||!start||(mode==='quote'?!end:!location.trim())}>{mode==='quote'?'计算留用费':'确认安排'}</button>
  </fieldset></form>}
  {error!=null&&<ErrorNotice error={error}/>}
  {quote&&<p role="status"><strong>预计 ¥{(quote.estimatedRetentionFen/100).toFixed(2)}</strong> · {Number(quote.estimatedMinutes.toFixed(2))} 分钟<br/>{quote.message}</p>}
  {quote&&write&&<OfferRetention path={path} row={row} startsAt={beijingInstant(start)} endsAt={beijingInstant(end)} done={()=>{show(null);setQuote(undefined);refresh();}}/>}
 </div>;
}

export function BlindBoxCustodyPanel({orderId,write,disabled,refreshKey,onChanged}:{orderId:string;write:boolean;disabled:boolean;refreshKey:number;onChanged?:()=>void}){
 const path='/admin/luxury/blind-box/orders/'+encodeURIComponent(orderId);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const result=await api.request<{items:Custody[];confirmed:ConfirmedCar[];pendingStay?:string|null}>(path+'/custody',{signal,permission:'luxury.read'});
  if(!Array.isArray(result.items)||!Array.isArray(result.confirmed)||result.items.some(row=>row.orderId!==orderId))throw Error('车辆记录与当前订单不一致，请重新读取');
  return result;
 },[path,orderId,refreshKey]);
 const read=useRead(load);
 const [retentionRevision,bumpRetention]=useState(0);
 const [precheck,choose]=useState('');
 const forReview=read.value?.items.find(row=>row.id===precheck&&lateCustody(row));
 const active=(row:Custody)=>!row.returnedAt&&Date.parse(row.deliveredAt)<=Date.now()&&Date.now()<Date.parse(row.segmentEndAt);
 const selected=read.value?.items.find(row=>row.id===precheck&&active(row));
 const refreshed=()=>{bumpRetention(n=>n+1);read.retry();onChanged?.();};
 return <section className="blind-custody-panel">
  <header><h3>随机抽卡 · 实车交还与轮换</h3><button className="button" onClick={read.retry}>刷新</button></header>
  {read.value?.pendingStay&&!read.error&&!disabled&&read.value.items.some(c=>c.id===read.value?.pendingStay&&!c.returnedAt)&&
   <DrawStay key={orderId+read.value.pendingStay} orderId={orderId} custodyId={read.value.pendingStay} write={write} onChanged={refreshed}/>}
  {read.value&&!disabled&&<SegmentCalendar key={orderId} orderId={orderId} write={write} onChanged={onChanged} refreshKey={refreshKey+retentionRevision}/>}
  {read.error instanceof ApiError&&read.error.code==='BLIND_BOX_R4_CONTRACT_REQUIRED'?<p>本单尚无可核实的已生效抽卡合同。</p>:
   read.error?<ErrorNotice error={read.error} retry={read.retry}/>:!read.value?<p>正在读取实车记录…</p>:
   !read.value.items.length?<p>暂无已核实的实车交付。完成客户交接后，按实际交车时刻起算轮换周期。</p>:
   <div className="blind-custody-scroll"><table><caption>以下时间均为北京时间</caption>
    <thead><tr><th>车辆 VIN / 交还</th><th>轮换截止 / 通知时限</th><th>客户接收 / 配车</th><th>办理</th></tr></thead>
    <tbody>{read.value.items.map(row=><tr key={row.id}><td><strong>{row.vin}</strong><small>交付 {time(row.deliveredAt)}</small>
     {row.returnedAt?<small>归还 {time(row.returnedAt)}</small>:<small>使用中</small>}</td>
     <td>{row.noticeDueAt?<>{time(row.rotationDueAt)}<small>通知须在 {time(row.noticeDueAt)} 前送达</small></>:<>本段到期交还<small>{time(row.segmentEndAt)}</small></>}</td>
     <td>{row.noticeDueAt?rotationNoticeLabel(row.rotation):'—'}
      {row.rotation&&<><small>{statusNames[row.rotation.status]??row.rotation.status} · {row.rotation.handoverLocation}</small>
       <small>交接 {time(row.rotation.exchangeAt)}</small>{row.rotation.receivedAt&&<small>接收 {time(row.rotation.receivedAt)}</small>}</>}</td>
     <td>{!disabled&&(row.exchangeBooked?<span>见下方指定换车</span>:<><CustodyActions key={row.id} row={row} path={path} write={write} refresh={refreshed}/>
      {lateCustody(row)&&<button type="button" className="button" aria-expanded={row.id===forReview?.id} onClick={()=>choose(row.id===forReview?.id?'':row.id)}>核算轮换超期</button>}
      {active(row)&&<button type="button" className="button" aria-expanded={row.id===selected?.id} onClick={()=>choose(row.id===selected?.id?'':row.id)}>指定换用预核验</button>}</>)}</td></tr>)}</tbody>
   </table></div>}
  {read.value&&!read.error&&!disabled&&<DesignationRequests orderId={orderId} rows={read.value.items} path={path} write={write} onTransfer={refreshed} refreshKey={refreshKey+retentionRevision}/>}
  {forReview&&!disabled&&<RotationSettlement key={forReview.id} row={forReview} path={path} write={write} close={()=>choose('')}/>}
  {selected&&!disabled&&<DesignatedPrecheck key={selected.id} row={selected} path={path} close={()=>choose('')}/>}
  {read.value&&!read.error&&<PhysicalHandovers path={path} write={write&&!disabled} custodies={read.value.items} confirmed={read.value.confirmed} refresh={refreshed}/>}
  {read.value&&!read.error&&<RetentionOffers orderId={orderId} path={path} rows={read.value.items} write={write&&!disabled} refreshKey={refreshKey+retentionRevision}/>}
 </section>;
}
