import {useCallback,useState} from 'react';
import {api,can,date,money} from '../core';
import {Command,CommandBoundary,endpoint} from '../domain-ui';
import {ReadState,useRead} from './workspace';
import {Facts} from './scene-workspace';
import {settlementRight} from './scene-models';
import {subscriptionPath} from './segmented-model';
import {accidentBody,readCustomerCharges,chargeStatus} from './customer-charges-model';
import {ChargeResolution} from './charge-resolution';
export function CustomerCharges({orderId,disabled,refreshKey}:{orderId:string;disabled:boolean;refreshKey:number}){
 const [epoch,refresh]=useState(0),path=subscriptionPath(orderId)+'/customer-charges';
 const load=useCallback(async(signal?:AbortSignal)=>readCustomerCharges(await api.request(path,{permission:'luxury-settlements.read',signal}),orderId),[path,orderId,epoch,refreshKey]);
 const read=useRead(load),v=read.value,financial=settlementRight(api.session?.user,true),operational=api.session?.user.role==='OPERATIONS'&&can(api.session.user.permissions,'luxury.write'),after=async()=>{await load();refresh(n=>n+1);};
 if(!v)return <ReadState {...read}/>;
 const proposalPermission=operational?'luxury.write':'luxury-settlements.write',sources=v.sources||{},accidents=sources.accidents||[],terminations=sources.terminations||[];
 return <section className="luxury-admin luxury-scene"><h3>事故及严重违约费用</h3><p>有责事故加速折旧费或全损重置损失按本次定损金额的30%核算，同一事故不叠加。线下处理并内部复核后，客户直接在App账单中支付。</p><CommandBoundary disabled={disabled}>
 {(financial||operational)&&accidents.length?<Command afterUpload={()=>{}} label="登记线下事故费用" path={path} permission={proposalPermission} revision={v.revision} initial={{loss:'REPAIRABLE',sameLossRecoveredAmount:0,offlineStatus:'CONFIRMED'}} fields={[
 {key:'serviceRequestId',label:'本单事故记录及履约车辆',kind:'select',required:true,choices:accidents.map((a:any)=>({value:a.choiceId??a.id,label:a.title}))},
 {key:'accidentAt',label:'事故发生时间（北京时间）',kind:'datetime-local',required:true},{key:'loss',label:'损失类型',kind:'select',required:true,choices:[{value:'REPAIRABLE',label:'可修复：加速折旧费'},{value:'TOTAL_LOSS',label:'全损：重置损失'}]},
 {key:'assessmentAmount',label:'本次定损金额（元）',kind:'money',required:true},{key:'assessmentReference',label:'定损单编号及出具方',required:true},{key:'responsible',label:'已核实客户对本次事故负有责任',kind:'check',required:true},
 {key:'sameLossRecoveredAmount',label:'同一损失已获赔金额（元）',kind:'money',required:true,hint:'只抵扣相同损失，修理费赔偿不重复抵扣独立折旧损失。'},{key:'sameLossRecoveryBasis',label:'已获赔依据',kind:'textarea'},
 {key:'evidenceFileIds',label:'定损及责任依据',kind:'files',required:true},{key:'offlineStatus',label:'线下处理结果',kind:'select',required:true,choices:[{value:'CONFIRMED',label:'线下已处理确定'},{value:'DISPUTED',label:'仍有争议，暂不出账'}]},
 {key:'handledAt',label:'线下处理时间（北京时间）',kind:'datetime-local',required:true},{key:'offlineNote',label:'线下处理情况',kind:'textarea',required:true},{key:'offlineEvidence',label:'线下处理凭据',kind:'files',required:true},{key:'note',label:'费用核定说明',kind:'textarea',required:true}
 ]} build={values=>accidentBody(sources,values)} after={after} note="不发起客户线上确认；仍有争议的费用先留存，待线下和解或有效法律依据经内部复核后出账。"/>:null}
 {(financial||operational)&&terminations.length?<Command afterUpload={()=>{}} label="登记严重违约费用" path={path} permission={proposalPermission} revision={v.revision} fields={[{key:'terminationId',label:'已生效的严重违约解除',kind:'select',required:true,choices:terminations.map((t:any)=>({value:t.id,label:t.title}))},{key:'evidenceFileIds',label:'违约与送达凭据',kind:'files',required:true},{key:'note',label:'核定说明',kind:'textarea',required:true}]} build={values=>({...values,kind:'SERIOUS_BREACH'})} after={after} note="按本单签约版本核定严重违约金额，不再叠加普通提前解除补偿或同一未履行部分的最低承诺费用。"/>:null}
 {!accidents.length&&!terminations.length&&(financial||operational)?<p>先在本订单登记事故服务记录或完成严重违约解除，再办理对应费用。</p>:null}
 {v.items.map((row:any)=><section className="panel" key={row.id}><h4>{row.title} · {chargeStatus[row.status]||row.status}</h4><Facts items={[["核定金额",money(row.amount)],...(row.calculation?.basis==='R4_SIGNED_DEPOSIT'&&Number.isSafeInteger(row.calculation.depositAmount)?[["签约固定保证金",money(row.calculation.depositAmount)]] as [string,string][]:[]),...(row.calculation?.assessmentAmount!==undefined?[["定损金额",money(row.calculation.assessmentAmount)],["计提比例","30%"],["同一损失已获赔",money(row.calculation.sameLossRecoveredAmount)]] as [string,string][]:[])]}/><p>{row.note}</p>{row.offlineHandling?<p>线下处理：{row.offlineHandling.status==='CONFIRMED'?'已核定':'有争议'} · {date(row.offlineHandling.handledAt)} · {row.offlineHandling.note}</p>:null}{row.customerReason?<p>客户意见：{row.customerReason}</p>:null}{row.evidence?.map((f:any,i:number)=><p key={f.id+':'+i}><a href={endpoint(path+'/'+encodeURIComponent(row.id)+'/files/'+encodeURIComponent(f.id))} target="_blank" rel="noreferrer">查看依据 {i+1}</a></p>)}{row.billId?<a className="button" href={'#bills?record='+encodeURIComponent(row.billId)}>查看应付账单</a>:null}
 {financial&&row.canReview?<Command afterUpload={()=>{}} label="独立复核核定费用" path={path+'/'+encodeURIComponent(row.id)+'/review'} permission="luxury-settlements.write" revision={row.revision} after={after}/>:null}
 {financial?<ChargeResolution path={path+'/'+encodeURIComponent(row.id)} row={row} after={after}/>:null}
 {financial&&row.canExecute?<Command afterUpload={()=>{}} label="生成客户应付账单" path={path+'/'+encodeURIComponent(row.id)+'/execute'} permission="luxury-settlements.write" revision={row.revision} after={after} note="依据已核定费用生成一次账单；支付及保证金冲抵按本单实际资金处理。"/>:null}</section>)}
 {!v.items.length?<p>本单暂无事故或严重违约费用。</p>:null}</CommandBoundary></section>;
}
