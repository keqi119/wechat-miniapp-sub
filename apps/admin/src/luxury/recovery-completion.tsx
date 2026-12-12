import {useCallback,useState} from 'react';
import {api,can,date} from '../core';
import {Command,CommandBoundary} from '../domain-ui';
import {ReadState,useRead} from './workspace';
import {Facts} from './scene-workspace';
import {subscriptionPath} from './segmented-model';
import {readRecoveries} from './customer-charges-model';
export function RecoveryCompletion({orderId,disabled,refreshKey}:{orderId:string;disabled:boolean;refreshKey:number}){
 const [epoch,refresh]=useState(0),path=subscriptionPath(orderId)+'/recoveries';
 const load=useCallback(async(signal?:AbortSignal)=>readRecoveries(await api.request(path,{permission:'luxury-settlements.read',signal}),orderId),[path,orderId,epoch,refreshKey]),read=useRead(load),v=read.value;
 const write=['ADMIN','OPERATIONS'].includes(api.session?.user.role||'')&&can(api.session?.user.permissions||[],'handovers.write'),after=async()=>{await load();refresh(n=>n+1);};
 if(!v)return <ReadState {...read}/>;const segments=v.sources?.segments||[],terminations=v.sources?.terminations||[];
 return <section className="luxury-admin luxury-scene"><h3>严重违约后的实际收车</h3><p>须已有生效的解除记录、实际接收凭据和已发布的归还查验。由另一名运营复核后完成收车，相关债务另行结算。</p><CommandBoundary disabled={disabled}>
 {write&&segments.length&&terminations.length?<Command label="登记已实际收回车辆" path={path} permission="handovers.write" fields={[{key:'segmentId',label:'本单已登记实际收回的用车段',kind:'select',required:true,choices:segments.map((s:any)=>({value:s.id,label:s.title}))},{key:'terminationId',label:'已生效的严重违约解除',kind:'select',required:true,choices:terminations.map((t:any)=>({value:t.id,label:t.title}))}]} build={values=>{const segment=segments.find((s:any)=>s.id===values.segmentId);if(!segment?.handoverId||!Number.isSafeInteger(segment.revision))throw Error('请重新核对本单实车接收记录');return {revision:segment.revision,handoverId:segment.handoverId,terminationId:values.terminationId};}} after={after}/>:null}
 {write&&(!segments.length||!terminations.length)?<p>先在本订单办理解除及实际接收、发布归还查验，满足条件后即可登记。</p>:null}
 {v.items.map((r:any)=><section className="panel" key={r.id}><h4>{r.status==='COMPLETED'?'实际收车已完成':'待独立复核实际收车'}</h4><Facts items={[["实际接收时间",date(r.receivedAt)],["收车里程",`${r.readingKm} 公里`]]}/><a className="button" href={'#handovers?record='+encodeURIComponent(r.handoverId)}>查看归还查验与凭据</a>{write&&r.canReview?<Command label="独立复核并完成实际收车" path={path+'/'+encodeURIComponent(r.id)+'/complete'} permission="handovers.write" revision={r.revision} after={after} note="核验解除生效、实车已接收及完整凭据后完成；不会记录为客户线上确认，费用仍按独立结算办理。"/>:null}</section>)}
 {!v.items.length?<p>本单暂无专门收车记录。</p>:null}</CommandBoundary></section>;
}
