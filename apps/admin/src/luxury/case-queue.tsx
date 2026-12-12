import {useState,type ReactNode} from 'react';
import {api,date} from '../core';
import {mainCarRights} from './models';
import {addr,Blockers,CaseFacts,Header,Link,useDocument,useRecord,type Work} from './scene-workspace';
import {caseRoute,cases,financeRoute,sceneRoute,nameOf,settlementRight,type Row,type ScopedSceneProps} from './scene-models';
import {Pager,ReadState,useQueue} from './workspace';
type QueueProps=ScopedSceneProps&{finance?:boolean;render:(c:Row,w:Work,write:boolean)=>ReactNode};
export function CaseQueue(props:QueueProps){return <CaseQueueBody key={props.orderId||'all'} {...props}/>;}
function CaseQueueBody({finance=false,render,orderId,selectedRecordId,onOpenRecord,disabled}:QueueProps){
 const [page,setPage]=useState(1),record=useRecord(!!orderId,selectedRecordId);
 const q=useQueue<Row>(cases,'',page,{finance,listPermission:'luxury-settlements.read',orderId,disabled});
 return <section className="luxury-admin luxury-scene"><Header title={finance?'补偿结算':'履约异常'} refresh={q.refresh} locked={q.locked} embedded={!!orderId}/>{q.notice}
 {record&&onOpenRecord&&<button className="text-button" type="button" onClick={()=>onOpenRecord(finance?financeRoute:caseRoute,'')}>收起详情</button>}
 {record&&<Detail key={record+':'+q.refreshVersion} id={record} orderId={orderId} onOpenRecord={onOpenRecord} finance={finance} work={q} render={render}/>}
 {!q.list.value?<ReadState {...q.list}/>:<><div className="luxury-admin-list">{q.list.value.items.map(c=><article className="panel" key={c.caseId}><h3>{orderId?'履约异常 '+c.caseId:'订单 '+c.orderId}</h3><p>{date(c.createdAt)} · {c.latestSettlement?nameOf(c.latestSettlement.status):'待提出结算'}</p><Link view={finance?financeRoute:caseRoute} id={c.caseId} onOpenRecord={onOpenRecord}>查看{finance?'结算':'履约事实'} {c.caseId}</Link></article>)}</div>{!q.list.value.items.length&&<p>暂无履约异常记录。</p>}<Pager page={page} total={q.list.value.total} locked={q.locked} change={setPage}/></>}</section>;
}
function Detail({id,finance,work,render,orderId,onOpenRecord}:Pick<QueueProps,'render'|'orderId'|'onOpenRecord'>&{id:string;finance:boolean;work:Work}){
 const read=useDocument<Row>(addr(cases,id),finance?'luxury-settlements.read':'luxury.read',{orderId,recordId:id}),c=read.value;
 if(!c)return <ReadState {...read}/>;
 const user=api.session?.user;
 return <article className="panel"><h2>异常记录 {c.id}</h2><nav>{!orderId&&<Link view="orders" id={c.orderId}>订单 {c.orderId}</Link>}{mainCarRights(user).read&&<Link view={sceneRoute} id={c.bookingId} onOpenRecord={onOpenRecord}>场景预约 {c.bookingId}</Link>}{!finance&&settlementRight(user,false)&&<Link view={financeRoute} id={c.id} onOpenRecord={onOpenRecord}>查看财务结算</Link>}</nav><Blockers items={c.blockers}/><CaseFacts facts={c.facts}/>{render(c,work,finance?settlementRight(user,true):mainCarRights(user).write)}</article>;
}
