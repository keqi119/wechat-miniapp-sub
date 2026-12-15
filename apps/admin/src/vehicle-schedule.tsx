import {useEffect,useState} from 'react';
import {api,can} from './core';
import {ErrorNotice,Loading} from './ui';
import {GuidanceLink} from './guidance-link';
import {supplyHref} from './vehicle-supply-model';
import {inventoryMonth,inventoryToday} from './luxury/inventory-model';
import {displayDateTime,labels,membershipText,monthShift,parseSchedule,scheduleDay,type Schedule} from './vehicle-schedule-model';
import './vehicle-schedule.css';

type Props={vehicleId:string;vehicleRevision?:number;refreshKey:number;active:boolean;powertrainType?:unknown;
 modelId?:unknown;compact?:boolean;onOpen?:()=>void};
export function VehicleSchedule({vehicleId,vehicleRevision,refreshKey,active,powertrainType,modelId,compact,onOpen}:Props){
 const [date,setDate]=useState(()=>inventoryToday().day),[retry,setRetry]=useState(0);
 const [year,month]=date.split('-').map(Number);
 const session=api.session,user=session?.user;
 const key=JSON.stringify([vehicleId,vehicleRevision,year,refreshKey,retry,user?.id,user?.role,user?.permissions]);
 const [result,setResult]=useState<{key:string;value?:Schedule;error?:unknown}>();
 useEffect(()=>{
  if(!active||!session)return;
  const controller=new AbortController();
  setResult(undefined);
  const current=()=>!controller.signal.aborted&&api.session===session;
  api.request<unknown>('/admin/vehicles/'+encodeURIComponent(vehicleId)+'/schedule?year='+year,{permission:'vehicles.read',signal:controller.signal})
   .then(value=>{if(current())setResult({key,value:parseSchedule(value,vehicleId,vehicleRevision,year)});})
   .catch(error=>{if(current())setResult({key,error});});
  return ()=>controller.abort();
 },[key,session,active]);
 if(!active)return null;
 const refresh=()=>setRetry(n=>n+1);
 const current=result?.key===key?result:undefined,view=current?.value;
 const right=(permission:string)=>!!user&&can(user.permissions,permission);
 const ev=powertrainType==='PURE_ELECTRIC'||powertrainType==='RANGE_EXTENDED';
 const manager=!!user&&['ADMIN','OPERATIONS'].includes(user.role||'');
 const links=!compact&&manager?<div className="schedule-links">
  {ev&&right('goods.read')?<GuidanceLink href={supplyHref(vehicleId,'STANDARD_SUBSCRIPTION')}>电车按车管理</GuidanceLink>:null}
  {right('goods.read')&&right('luxury.read')?<GuidanceLink href={supplyHref(vehicleId,'LUXURY_MAINCAR')}>管理共享车源</GuidanceLink>:null}
  {right('luxury.read')?<GuidanceLink href={'#luxury-inventory?'+new URLSearchParams({vehicleId,...(typeof modelId==='string'&&modelId?{modelId}:{})})}>豪车库存</GuidanceLink>:null}
 </div>:null;
 const occupied=view?.current?.length?view.current.map(k=>labels[k]).join(' · '):'当前无占用记录';
 const header=<div className="schedule-summary">
  {view?.current?<span><small>当前占用</small><strong>{occupied}</strong></span>:null}
  {view?.membership?<><span><small>参与业务</small>{membershipText(view).join(' / ')}</span>
   <span><small>共享车源</small>{view.shared?'已启用':'未启用'}</span></>:null}
  {compact&&onOpen?<button type="button" className="text-button" onClick={onOpen}>查看档期</button>:links}
 </div>;
 const issue=current?.error?<ErrorNotice error={current.error} retry={refresh}/>:!view?<Loading label="读取车辆档期"/>:null;
 if(compact)return <div className="schedule-overview" aria-label="车辆使用概况">{issue??header}</div>;
 const move=(offset:number)=>setDate(monthShift(date,offset));
 const picked=view&&scheduleDay(view,date);
 const blanks=(new Date(Date.UTC(year,month-1,1)).getUTCDay()+6)%7;
 return <section className="vehicle-schedule" aria-label="本车档期">
  {view?header:links}
  <div className="schedule-toolbar">
   <button className="button" type="button" aria-label="上个月" disabled={year===2000&&month===1} onClick={()=>move(-1)}>‹</button>
   <strong>{year} 年 {month} 月</strong>
   <button className="button" type="button" aria-label="下个月" disabled={year===9998&&month===12} onClick={()=>move(1)}>›</button>
   <button className="button" type="button" onClick={()=>setDate(inventoryToday().day)}>今天</button>
   <input aria-label="查看日期" type="date" value={date} min="2000-01-01" max="9998-12-31" onChange={e=>{if(e.target.validity.valid&&e.target.value)setDate(e.target.value);}}/>
   <button className="text-button" type="button" onClick={refresh}>刷新档期</button>
  </div>
  {issue}
  {view&&picked?<div className="schedule-layout">
   <div className="schedule-grid" role="group" aria-label={year+' 年 '+month+' 月'}>
    {['一','二','三','四','五','六','日'].map(w=><small key={w}>{w}</small>)}
    {inventoryMonth(year,month).map((day,i)=>{
     const info=scheduleDay(view,day);
     return <button key={day} type="button" className="schedule-date" aria-pressed={day===date}
      aria-label={day+' '+labels[info.kind]} data-kind={info.kind} style={!i?{gridColumnStart:blanks+1}:undefined} onClick={()=>setDate(day)}>
      <b>{Number(day.slice(-2))}</b><span>{labels[info.kind]}</span>
     </button>;
    })}
   </div>
   <aside className="schedule-events" aria-live="polite">
    <h3>{date}</h3>
    {picked.intervals.length?picked.intervals.map((item,i)=><div key={i} data-kind={item.kind}>
     <strong>{labels[item.kind]}</strong>
     <p>{displayDateTime(item.startAt)} 至 {displayDateTime(item.endAt)}</p>
     {item.kind==='PROJECTED'?<p>归还时间仅作预计，仍需核实车辆已收回。</p>:null}
    </div>):<strong>{labels[picked.kind]}</strong>}
    <footer>上海时间 · {displayDateTime(view.asOf)} 更新<br/>按年显示记录，结束时刻不计入占用。空闲仅表示未查到占用，实际供车还需核对车况、保险与合作资格。</footer>
   </aside>
  </div>:null}
 </section>;
}
