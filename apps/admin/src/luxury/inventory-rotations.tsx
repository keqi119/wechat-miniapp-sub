import {useCallback,useState} from 'react';
import {api} from '../core';
import {BlindBoxCustodyPanel} from './blind-box-custody';
import {inputDate} from './scene-models';
import {ReadState,useRead} from './workspace';
import './inventory-rotations.css';

const steps={PLAN:'待安排交接',VERIFY:'待核对候选',AWAITING_RECEIPT:'待客户签收',AWAITING_DRAW:'待免费抽取',
 AWAITING_CONFIRMATION:'待确认车辆',AWAITING_RETURN:'待实际交还',RESCHEDULE:'待重排交接'};
const flags={NONE:'',DUE_SOON:'通知时限将至',UNPROVEN:'缺少按时送达凭证',CHECK_RETURN:'核对实际归还'};
type Task={orderId:string;custodyId:string;vin:string;plateNumber:string|null;title:string|null;
 deadlineAt:string;noticeDueAt:string;exchangeAt:string|null;issuedAt:string|null;receivedAt:string|null;
 state:keyof typeof steps;risk:keyof typeof flags};
const time=(value:string|null)=>value?inputDate(value).slice(0,16).replace('T',' '):'—';
export function useRotationQueue(refreshKey:number){
 const [expanded,expand]=useState(false);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const result=await api.request<{items:Task[]}>('/admin/luxury/blind-box/rotation-tasks',{signal,permission:'luxury.read'});
  if(!Array.isArray(result.items)||result.items.some(t=>!t?.orderId||!t.custodyId||
    !Object.hasOwn(steps,t.state)||!Object.hasOwn(flags,t.risk)||!Number.isFinite(Date.parse(t.deadlineAt))||
    !Number.isFinite(Date.parse(t.noticeDueAt))||[t.exchangeAt,t.issuedAt,t.receivedAt].some(v=>v!==null&&!Number.isFinite(Date.parse(v)))))
   throw Error('轮换待办数据不完整，请刷新后核对');
  return result.items;
 },[refreshKey]);
 const read=useRead(load);
 return {read,expanded,toggle:()=>expand(value=>!value),count:read.value?.length??(read.error?'读取失败':'…'),
  attention:read.value?.filter(row=>row.risk!=='NONE').length??0};
}

export function InventoryRotationQueue({queue,write,refreshKey}:{queue:ReturnType<typeof useRotationQueue>;write:boolean;refreshKey:number}){
 const [selected,select]=useState('');
 const {read}=queue;
 const active=read.value?.find(t=>t.custodyId===selected);
 return <section className="panel inventory-rotations" aria-label="随机抽卡轮换待办">
  <header><h2>随机抽卡 · 轮换待办</h2><span>全部在用车辆 · 按轮换截止时间排序 · 北京时间</span>
   <button className="button" onClick={read.retry}>更新待办</button></header>
  {!read.value?<ReadState {...read}/>:!read.value.length?<p>当前没有需要轮换的实车。</p>:
   <div className="inventory-rotation-scroll"><table>
    <thead><tr><th>当前车辆</th><th>最晚送达</th><th>发布 / 客户签收</th><th>轮换截止 / 约定交接</th><th>进度</th><th>操作</th></tr></thead>
    <tbody>{read.value.map(t=><tr key={t.custodyId} aria-selected={selected===t.custodyId}>
     <td><strong>{t.plateNumber||'待核对车牌'}</strong> {t.title}<small>{t.vin}</small></td>
     <td><time dateTime={t.noticeDueAt}>{time(t.noticeDueAt)}</time>{flags[t.risk]&&<small className="rotation-risk">{flags[t.risk]}</small>}</td>
     <td>{time(t.issuedAt)}<small>{t.receivedAt?time(t.receivedAt):t.issuedAt?'尚无签收记录':'尚未发布'}</small></td>
     <td>{time(t.deadlineAt)}<small>{t.exchangeAt?time(t.exchangeAt):'待安排'}</small></td>
     <td>{steps[t.state]}</td>
     <td><button className="button" aria-expanded={selected===t.custodyId}
      onClick={()=>select(t.custodyId===selected?'':t.custodyId)}>{selected===t.custodyId?'收起':write?'办理轮换':'查看轮换'}</button></td>
    </tr>)}</tbody>
   </table></div>}
  {active&&<BlindBoxCustodyPanel key={active.orderId} orderId={active.orderId} write={write} disabled={false} refreshKey={refreshKey} onChanged={read.retry}/>}
 </section>;
}
