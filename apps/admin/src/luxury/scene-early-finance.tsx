import {useCallback,useState} from 'react';
import {api,money,date} from '../core';
import {Command,CommandBoundary} from '../domain-ui';
import {ReadState,useRead} from './workspace';
import {Facts} from './scene-workspace';
import {nameOf,settlementRight} from './scene-models';
import {readEarlyFinance,earlyAmounts} from './segmented-finance-model';
export function SceneEarlyFinance({orderId,bookingId,disabled}:{orderId:string;bookingId:string;disabled:boolean}){
 const [epoch,refresh]=useState(0),path='/admin/luxury/subscriptions/'+encodeURIComponent(orderId)+'/scenes/'+encodeURIComponent(bookingId)+'/early-return-finance';
 const load=useCallback(async(signal?:AbortSignal)=>readEarlyFinance(await api.request(path,{permission:'luxury-settlements.read',signal}),orderId,bookingId),[path,orderId,bookingId,epoch]),read=useRead(load),v=read.value,write=settlementRight(api.session?.user,true),after=async()=>{await load();refresh(n=>n+1);};
 if(!v)return <ReadState {...read}/>;const s=v.settlement;
 return <section className="panel"><h3>场景提前归还费用核定</h3><Facts items={[["实际交付",date(v.confirmed.actualStartAt)],["实际归还",date(v.confirmed.actualReturnAt)],["原确认天数",v.confirmed.confirmedDays],["原确认场景总额",money(v.confirmed.confirmedTotalFen)]]}/><p>服务费不退；升级费按实际占用向上取整至日，最低3日。运输费须核对实际履行凭据。已实付超额按本单退款记录办理。</p><CommandBoundary disabled={disabled}>{!s&&write&&v.canPropose?<Command label="提交早还费用核定" path={path+'/propose'} permission="luxury-settlements.write" revision={v.revision} build={()=>({sourceHash:v.sourceHash})} fields={[{key:'performedTransportFen',label:'实际履行运输费（元）',kind:'money',required:true},{key:'evidenceFileIds',label:'运输履行依据',kind:'files',required:true}]} after={after}/>:null}{s?<><h4>{nameOf(s.status)}</h4>{s.evidence?.map((file:any)=><p key={file.id}><a href={api.luxuryEarlyFinanceFileUrl(orderId,bookingId,file.id)} target="_blank" rel="noreferrer">运输履行依据 · {file.name}</a></p>)}<p>核定升级计费 {s.amounts.chargedDays} 天</p><Facts items={Object.entries(earlyAmounts).map(([key,label])=>[label,money(s.amounts[key])])}/>{s.deadline?.dueAt?<p>退款期限 {date(s.deadline.dueAt)}</p>:null}{write&&s.canReview?<Command label="独立复核早还费用" permission="luxury-settlements.write" path={path+'/review'} revision={s.revision} build={()=>({sourceHash:s.sourceHash})} after={after}/>:null}{write&&s.canExecute?<Command label="执行已确认早还结算" permission="luxury-settlements.write" path={path+'/execute'} revision={s.revision} build={()=>({sourceHash:s.sourceHash})} after={after}/>:null}</>:<p>待财务核定实际履行运输费。</p>}</CommandBoundary></section>;
}
