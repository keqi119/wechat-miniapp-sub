import {requiresMainCarDisclosure} from './r4-disclosure.ts';
import {useCallback,useState} from 'react';
import {api,can,date} from '../core';
import {Command,CommandBoundary,FormFields,endpoint} from '../domain-ui';
import type {BusinessField,BusinessValue} from '../domain-commands';
import {exitRead,exitCanPropose} from '../electronic-exit-model';
import {ReadState,useRead} from './workspace';
import {breachTerminationBody,trafficStatuses} from './breach-termination-model';
const file=(key:string,label:string):BusinessField=>({key,label,kind:'files',required:true});
const instant=(key:string,label:string):BusinessField=>({key,label:label+'（北京时间）',kind:'datetime-local',required:true});
function roadFields(source:any,files?:BusinessValue){
 const choices=(Array.isArray(files)?files:[]).map((id,index)=>({value:String(id),label:'违约凭据 '+(index+1)}));
 const proof=(key:string,label:string):BusinessField=>({key,label,kind:'select',choices,required:true});
 const delivery:BusinessField={key:'assignmentId',label:'本单交付车辆',kind:'select',required:true,
  choices:(source.assignments||[]).map((a:any)=>({value:a.id,label:a.vehicleId+' · '+date(a.startAt)+' 至 '+(a.endAt?date(a.endAt):'使用中')})),
  hint:source.assignments?.length?'按实际交付时间选择本单车辆。':'本单尚无车辆交付记录，请先核对交接资料。'};
 const speed:BusinessField[]=[delivery,
  {key:'actualKmh',label:'实际车速（公里/小时）',required:true,hint:'实际车速达到 180 公里/小时且超过道路限速。'},
  {key:'limitKmh',label:'道路限速（公里/小时）',required:true},
  proof('speedEvidenceFileId','实际车速凭据'),proof('limitEvidenceFileId','道路限速凭据')];
 const traffic:BusinessField[]=[
  instant('noticeArrivedAt','违法通知实际到达'),
  {key:'requirements',label:'通知处理要求',kind:'textarea',required:true},
  proof('arrivalEvidenceFileId','违法通知到达凭据'),proof('noticeEvidenceFileId','违法通知正文凭据'),
  {key:'records',label:'通知所列违法记录',kind:'rows',required:true,hint:'通知实际到达超过 7 个自然日后，仅合计无正当理由仍未处理的本单记分，须超过 6 分。',fields:[
   {key:'reference',label:'官方违法记录编号',required:true},delivery,instant('occurredAt','违法发生时间'),
   {key:'points',label:'违法记分',kind:'number',required:true},{key:'fineAmount',label:'实际罚款（元）',kind:'money',required:true},
   {key:'status',label:'处理状态',kind:'select',required:true,choices:trafficStatuses},
   proof('officialEvidenceFileId','官方违法凭据'),proof('reviewEvidenceFileId','处理情况核验凭据')]}];
 return [...speed.map(f=>({...f,when:{key:'category',value:'EXCESS_SPEED'}})),...traffic.map(f=>({...f,when:{key:'category',value:'TRAFFIC_NEGLECT'}}))];
}
function fields(source:any,files?:BusinessValue,category?:BusinessValue):BusinessField[]{
 const r4=requiresMainCarDisclosure(source.documentRelease),road=r4&&(category==='EXCESS_SPEED'||category==='TRAFFIC_NEGLECT');
 return [
 {key:'category',label:'严重违约事实',kind:'select',required:true,choices:[{value:'OVERDUE_PAYMENT',label:'欠费超过3个自然日且催告未补救'},{value:'OVERDUE_RETURN',label:'迟还超过3个自然日'},{value:'USE_VIOLATION',label:'转租、危险驾驶等严重用车违规'},{value:'MATERIAL_RISK',label:'严重侵害出租方或平台权益的风险'},...(r4?[{value:'EXCESS_SPEED',label:'超速且实际车速达到 180 公里/小时'},{value:'TRAFFIC_NEGLECT',label:'无正当理由逾期未处理交通违法'}]:[])]},
 {key:'billId',label:'逾期待付账单',kind:'select',required:true,when:{key:'category',value:'OVERDUE_PAYMENT'},choices:(source.bills||[]).map((b:any)=>({value:b.id,label:b.title}))},
 {key:'reason',label:'违约事实与解除原因',kind:'textarea',required:true},{key:'clause',label:'对应合同条款及具体义务',kind:'textarea',required:true},{key:'legalBasis',label:'解除权依据',kind:'textarea',required:true},
 instant('groundOccurredAt',road?(category==='TRAFFIC_NEGLECT'?'逾期未处理核验时间':'超速发生时间'):'违约事实发生时间'),
 {...file('groundEvidenceFileIds','完整违约事实凭据'),hint:road?'按上传顺序编号，同一附件可在下方多次引用。':undefined},
 ...(r4?roadFields(source,files):[]),
 {key:'senderPersonReference',label:'实际发函人姓名及职务',required:true},{key:'senderAuthorityScope',label:'发函授权范围',kind:'textarea',required:true},instant('authorityFrom','授权开始'),instant('authorityUntil','授权到期'),file('authorityEvidenceFileIds','主体授权依据'),
 {key:'cureMode',label:'催告与补救',kind:'select',required:true,choices:[{value:'DEMAND',label:'已催告并给出补救期限'},{value:'IMMEDIATE',label:'有明确即时解除依据'}]},
 ...([{key:'demand',label:'催告内容',kind:'textarea',required:true},instant('cureArrivedAt','催告实际到达'),instant('cureDeadline','补救期限截止'),file('cureArrivalEvidenceFileIds','催告到达凭据'),instant('unremediedAt','确认仍未补救'),file('unremediedEvidenceFileIds','未补救的核验凭据')] as BusinessField[]).map(f=>({...f,when:{key:'cureMode',value:'DEMAND'}})),
 {key:'noCureLegalBasis',label:'无需补救期限的具体即时解除依据',kind:'textarea',required:true,when:{key:'cureMode',value:'IMMEDIATE'}},
 ...source.recipients.flatMap((r:any,i:number)=>{const k='notice'+i+'_',label=r.label||'通知接收方';return [{key:k+'channel',label:label+'：约定通知渠道',required:true},{key:k+'channelSource',label:label+'：渠道约定依据',required:true},{key:k+'content',label:label+'：完整通知内容',kind:'textarea',required:true},{key:k+'contentVersion',label:label+'：通知版本或文号',required:true},instant(k+'arrivedAt',label+'：通知实际到达'),file(k+'arrivalEvidenceFileIds',label+'：到达凭据'),{key:k+'promptChannel',label:label+'：同步提醒渠道',required:true},instant(k+'promptArrivedAt',label+'：提醒实际到达'),file(k+'promptEvidenceFileIds',label+'：提醒凭据')] as BusinessField[];}),
 instant('effectAt','解除实际生效时间')
 ];}
export function BreachTermination({orderId,disabled,refreshKey}:{orderId:string;disabled:boolean;refreshKey:number}){
 const [epoch,refresh]=useState(0),path='/admin/orders/'+encodeURIComponent(orderId);
 const load=useCallback(async(signal?:AbortSignal)=>exitRead(await api.request(path+'/termination',{permission:'orders.read',signal}),orderId),[path,orderId,epoch,refreshKey]),read=useRead(load),v=read.value,write=['ADMIN','OPERATIONS'].includes(api.session?.user.role||'')&&can(api.session?.user.permissions||[],'orders.write'),after=async()=>{await load();refresh(n=>n+1);};
 if(!v)return <ReadState {...read}/>;const s=v.case,source=v.breachSources;
 return <section className="luxury-admin luxury-scene"><h3>严重违约解除</h3><p>普通欠费或迟还须超过3个自然日。严重用车违规与重大权益风险按实际事实核验。先完成授权、通知到达及适用的催告程序，再由另一名运营复核。</p><CommandBoundary disabled={disabled}>
 {write&&source&&exitCanPropose(v)?<Command afterUpload={()=>{}} label="登记严重违约解除与通知" path={path+'/unilateral-termination'} permission="orders.write" fields={fields(source)} renderFields={requiresMainCarDisclosure(source.documentRelease)?props=><FormFields {...props} fields={fields(source,props.values.groundEvidenceFileIds,props.values.category)}/>:undefined} build={values=>breachTerminationBody(v,values)} after={after} note="仅登记已发生且有证据的事实；不会自动扣押金、发送通知或标记车辆已归还。"/>:null}
 {s?.kind==='UNILATERAL'?<><h4>{s.state==='PROPOSED'?'待独立复核':'解除记录'}</h4><p>{s.reason}</p>{s.effectiveAt?<p>解除生效：{date(s.effectiveAt)}</p>:null}{v.reviewSource?.proposal?.evidence?.map((f:any,i:number)=><p key={f.id}><a href={endpoint('/admin/terminations/'+encodeURIComponent(s.id)+'/files/'+encodeURIComponent(f.id))} target="_blank" rel="noreferrer">查看违约、授权及通知凭据 {i+1}</a></p>)}{write&&s.state==='PROPOSED'?<Command afterUpload={()=>{}} label="独立复核严重违约解除" path={'/admin/terminations/'+encodeURIComponent(s.id)+'/review'} permission="orders.write" revision={s.revision} fields={[{key:'decision',label:'复核结论',kind:'select',required:true,choices:[{value:'VERIFIED',label:'证据与解除条件核验通过'},{value:'REJECTED',label:'退回补正'}]},{key:'note',label:'核验意见',kind:'textarea',required:true}]} after={after}/>:null}</>:null}
 </CommandBoundary></section>;
}
