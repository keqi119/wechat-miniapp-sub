import {useCallback,useRef,useState} from 'react';
import {api,can,money} from '../core';
import {GuidanceLink,resourceHref} from '../guidance-link';
import {taskSelectionHref} from '../electronic-contract-model';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {beijingField,type Custody} from './blind-box-custody-model';

export function OfferRetention({path,row,startsAt,endsAt,done}:{path:string;row:Custody;startsAt:string;endsAt:string;done:()=>void}){
 const [location,setLocation]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
 const sending=useRef(false);
 async function send(){
  if(sending.current||location.trim().length<2)return;
  sending.current=true;setBusy(true);setError(undefined);
  try{
   await api.request(path+'/retentions',{method:'POST',permission:'luxury.write',body:{custodyId:row.id,startsAt,endsAt,handoverLocation:location.trim(),idempotencyKey:crypto.randomUUID()}});
   done();
  }catch(e){setError(e);}finally{setBusy(false);sending.current=false;}
 }
 return <div className="blind-custody-actions"><label>期满交还地点<input value={location} maxLength={200} onChange={e=>setLocation(e.target.value)} disabled={busy}/></label>
  <button type="button" className="button" disabled={busy||location.trim().length<2} onClick={()=>void send()}>提交报价供客户核对</button>
  {error!=null&&<ErrorNotice error={error}/>}</div>;
}
type Offer={ownerName:string;subscriptionOwnerName?:string;signingKind?:'VEHICLE_SWAP'|'BLIND_BOX_CROSS_RETENTION';id:string;orderId:string;custodyId:string;vin:string;status:string;startsAt:string;endsAt:string;estimatedFen:number;statement?:{amountFen:number;actualMinutes:number;termCount:number};revision:number;taskId:string|null;billId:string|null;settled:boolean};
const labels:Record<string,string>={OFFERED:'待客户核对',AWAITING_SIGNATURE:'待签署',EFFECTIVE:'已生效',CANCELLED:'已取消',REVIEW:'归档待复核'};
const when=(time:string)=>beijingField(time).slice(0,16).replace('T',' ');
export function RetentionOffers({path,orderId,rows,write,refreshKey}:{path:string;orderId:string;rows:Custody[];write:boolean;refreshKey:number}){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const result=await api.request<{items:Offer[]}>(path+'/retentions',{permission:'luxury.read',signal});
  if(!Array.isArray(result.items)||result.items.some(r=>r.orderId!==orderId||!r.ownerName?.trim()||
   (r.signingKind==='BLIND_BOX_CROSS_RETENTION'?!r.subscriptionOwnerName?.trim():
    (r.signingKind!==undefined&&r.signingKind!=='VEHICLE_SWAP')||r.subscriptionOwnerName!==undefined)))throw Error('本单留用资料待重新读取');
  return result.items;
 },[orderId,path,refreshKey]);
 const read=useRead(load),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false),sending=useRef(false);
 const perms=api.session?.user.permissions||[];
 async function submit(r:Offer,action:'prepare'|'settle'|'cancel'){
  if(!write||sending.current)return;sending.current=true;setBusy(true);setError(undefined);
  try{
   if(action==='prepare')await api.request('/admin/electronic-documents/prepare',{method:'POST',permission:'electronic-documents.write',body:{kind:r.signingKind??'VEHICLE_SWAP',resourceId:r.id,revision:r.revision,idempotencyKey:'b04-prepare:'+r.id+':'+r.revision}});
   else await api.request(path+'/retentions/'+encodeURIComponent(r.id)+'/'+action,{method:'POST',permission:action==='settle'?'bills.write':'luxury.write',...(action==='cancel'?{body:{revision:r.revision}}:{})});
   read.retry();
  }catch(e){setError(e);}finally{sending.current=false;setBusy(false);}
 }
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value?.length)return null;
 return <div className="blind-custody-scroll"><table><caption>原车留用确认单（B04）</caption><thead><tr><th>车辆与出租方</th><th>留用期间</th><th>留用费用</th><th>进度与办理</th></tr></thead>
  <tbody>{read.value.map(r=><tr key={r.id}><td>{r.vin}
   {r.subscriptionOwnerName&&<small>订阅出租方 · {r.subscriptionOwnerName}</small>}
   <small>{r.subscriptionOwnerName?'实际出租方':'出租方'} · {r.ownerName}</small></td><td>{when(r.startsAt)} 至 {when(r.endsAt)}</td><td>{r.statement?<><strong>实际 {money(r.statement.amountFen)}</strong>
   <small>共 {Number(r.statement.actualMinutes.toFixed(3))} 分钟 · {r.statement.termCount} 段</small>
   <small>本段报价 {money(r.estimatedFen)}</small></>:<>报价 {money(r.estimatedFen)}</>}</td><td>{r.settled?'已结算':labels[r.status]}
   <div className="actions">
   {write&&r.status==='AWAITING_SIGNATURE'&&!r.taskId&&can(perms,'electronic-documents.write')&&<button className="button" disabled={busy} onClick={()=>void submit(r,'prepare')}>{r.signingKind==='BLIND_BOX_CROSS_RETENTION'?'准备四方签署':'准备三方签署'}</button>}
   {r.taskId&&can(perms,'electronic-documents.read')&&<GuidanceLink href={taskSelectionHref(resourceHref('orders',orderId,'contracts'),r.taskId)}>查看签署文件</GuidanceLink>}
   {write&&r.status==='EFFECTIVE'&&rows.some(c=>c.id===r.custodyId&&c.returnedAt)&&can(perms,'bills.write')&&!r.settled&&<button className="button" disabled={busy} onClick={()=>void submit(r,'settle')}>按实收车结算</button>}
   {r.settled&&(r.billId&&can(perms,'bills.read')?<GuidanceLink href={resourceHref('bills',r.billId,'details')}>查看留用账单</GuidanceLink>:<span>{r.statement?.amountFen===0?'无需收款':'见本次留用结算'}</span>)}
   {write&&['OFFERED','AWAITING_SIGNATURE'].includes(r.status)&&!r.taskId&&<button className="button" disabled={busy} onClick={()=>void submit(r,'cancel')}>撤回报价</button>}
   </div></td></tr>)}</tbody></table>{error!=null&&<ErrorNotice error={error}/>}</div>;
}
