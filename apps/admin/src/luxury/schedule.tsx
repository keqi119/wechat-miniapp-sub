import {useState} from 'react';
import {date,type Page} from '../core';
import {Gate,Pager,ReadState} from './workspace';
import {Header,Facts,Form,Link,useDocument} from './scene-workspace';
import {schedule,sceneRoute,holdLabel,iso,nameOf,orderQueueQuery,type ScheduleRow,type ScopedSceneProps} from './scene-models';
export function LuxurySchedulePage(props:ScopedSceneProps={}){return <Gate><Schedule key={props.orderId||'all'} {...props}/></Gate>;}
function Schedule({orderId,onOpenRecord}:ScopedSceneProps){
 const [page,setPage]=useState(1),[range,setRange]=useState('');
 const read=useDocument<Page<ScheduleRow>&{asOf:string}>(schedule+'?page='+page+'&pageSize=20'+range+orderQueueQuery(orderId),'luxury.read',{orderId,schedule:true});
 return <section className="luxury-admin luxury-scene"><Header title="场景排期" refresh={read.retry} locked={false} embedded={!!orderId}/>
 <Form title="筛选计划时间" locked={false} fields={[{key:'from',label:'起始时间',type:'time'},{key:'to',label:'结束时间',type:'time'}]} submit={v=>{const from=iso(v.from),to=iso(v.to);if(from>=to)throw Error('结束时间须晚于起始');setPage(1);setRange('&'+new URLSearchParams({fromAt:from,toAt:to}));}}/>{range&&<button className="button" onClick={()=>{setRange('');setPage(1);}}>清除筛选</button>}
 {!read.value?<ReadState {...read}/>:<><p>占用核对时间 {date(read.value.asOf)}。所有尚未释放的车辆持续独占。</p>
 {read.value.items.map(({scenario:s,holds})=><article className="panel" key={s.id}><h2><Link view={sceneRoute} id={s.id} onOpenRecord={onOpenRecord}>{nameOf(s.reason)} · {s.id}</Link></h2><Facts items={[[ '计划出程',date(s.startAt)],['原定返程',date(s.endAt)],['现行结束时间',date(s.effectiveReturnAt)],['报价截止',date(s.quote?.expiresAt)],['现行终局',nameOf(s.effectiveReturnDisposition)]]}/>
 {holds.map(h=><p key={h.id}>{nameOf(h.role)} · {h.vehicleId} · {holdLabel(h)}{h.expiresAt&&' · 截止 '+date(h.expiresAt)}</p>)}{!holds.length&&<p>暂无本次预约的占车记录。</p>}</article>)}
 {!read.value.items.length&&<p>当前范围没有排期记录。</p>}<Pager page={page} total={read.value.total} change={setPage} locked={false}/></>}</section>;
}
