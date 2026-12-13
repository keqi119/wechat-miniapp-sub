import {useEffect,useRef,useState} from 'react';
import {api,moneyToCents} from './core';
import {Command,CommandInputError,FormFields,DetailActions,DetailSummary,decision,reason,textField,own,type Row} from './domain-ui';
import type {BusinessField} from './domain-commands';
import {ErrorNotice} from './ui';
import {hasPartnerCapability} from './partner-operations';
import {attachment} from './partner-finance-evidence';
import {beijingTime,yuan} from './partner-fixed-rent-model';
import './statement-recovery.css';

const can=(name:string)=>hasPartnerCapability(api.session?.user,'partner.'+name);
type Context={row:Row;path:string;reload:()=>Promise<void>};
const instant=(key:string,label:string):BusinessField=>({key,label,kind:'datetime-local',includeSeconds:true,required:true});
const bj=(time:unknown)=>beijingTime(String(time)).replace(' ','T')+'+08:00';
const limit=(source:Row|undefined,total:number)=>Math.min(source?.availableFen??0,total);

function Compare({source,outstanding,raw,offset}:{source?:Row;outstanding:number;raw:unknown;offset:boolean}){
 const max=limit(source,outstanding);
 let value=0;
 try{value=moneyToCents(String(raw||''));}catch{/* An incomplete amount has no remaining balance yet. */}
 const valid=value>0&&value<=max;
 return <div className="c04-compare" aria-live="polite">
  <div><span>调减待处理</span><strong>{yuan(outstanding)}</strong></div>
  <div><span>本次可{offset?'抵销':'返还'}</span><strong>{source?yuan(max):'请选择明细'}</strong></div>
  <div><span>复核后待处理</span><strong>{valid?yuan(outstanding-value):'—'}</strong></div>
  {source&&<p>{offset?'目标应付余额 ':'对应付款可返还余额 '}{yuan(source.availableFen)}
   {valid&&'　·　本次复核后 '+yuan(source.availableFen-value)}
   {source.targetDueOn&&'　·　应付到期日 '+source.targetDueOn}</p>}
 </div>;
}

function Entry({row,path,reload,sources,offset}:{sources:Row[];offset:boolean}&Context){
 const outstanding=row.c04.recoveryProgress.outstandingFen;
 const first=sources.length===1?sources[0]:null;
 const title=offset?'抵销':'返还';
 const choices=sources.map((s,i)=>({value:String(i),label:(offset?
  s.targetMonth+' · '+s.plateNumber+' · '+s.documentNumber:beijingTime(s.paidAt).slice(0,10)+' · '+s.plateNumber+' · '+s.reference)+' · '+yuan(s.availableFen)}));
 return <Command label={'登记'+title} submitLabel="提交独立复核" revision={row.revision} path={path}
  after={reload} afterUpload={()=>{}} initial={{selection:first?'0':'',targetDueOn:first?.targetDueOn||'',targetDueBasis:first?.targetDueBasis||''}}
  note={offset?'请核对双方主体、到期日和有效依据。仅登记已实际执行的抵销，复核前暂停目标单新的付款申请。':
   '请核对原付款和退回资金的到账回单。仅登记已经到账的款项，保存不会发起收款。'}
  fields={[
   {key:'selection',label:offset?'被抵销的应付明细':'原付款明细',kind:'select',choices,required:true},
   {key:'amountFen',label:'本次金额（元）',kind:'money',required:true},
   {key:'basis',label:'处理依据',kind:'select',required:true,choices:[
    {value:'BILATERAL',label:'双方确认'},{value:'EFFECTIVE_DOCUMENT',label:'生效调解或裁判文书'},
    ...(offset?[{value:'OFFSET_NOTICE',label:'已生效的抵销通知'}]:[])]},
   textField('basisRef','依据编号'),instant('basisAt','依据生效时间'),
   {key:'dueOn',label:'返还约定到期日',kind:'date',required:true},
   ...(offset?[{key:'targetDueOn',label:'应付明细到期日',kind:'date' as const,required:true},textField('targetDueBasis','到期日依据')]:[]),
   textField('reference',offset?'抵销执行编号':'到账回单号'),instant('executedAt','实际执行时间'),
   {key:'note',label:'处理说明',kind:'textarea',required:true,hint:'以上时间均按北京时间填写。'},
   {...attachment(row.ownerId,'PAYMENT'),key:'basisFileIds',label:'处理依据原件'},
   {...attachment(row.ownerId,'PAYMENT'),label:offset?'实际抵销凭证':'到账回单原件'},
  ]}
  renderFields={props=><>
   <Compare offset={offset} source={props.values.selection?sources[Number(props.values.selection)]:undefined}
    raw={props.values.amountFen} outstanding={outstanding}/>
   <FormFields {...props} setValues={next=>{
    if(offset&&next.selection!==props.values.selection){
     const source=sources[Number(next.selection)];
     props.setValues({...next,targetDueOn:source?.targetDueOn||'',targetDueBasis:source?.targetDueBasis||''});
    }else props.setValues(next);
   }}/>
  </>}
  build={({selection,...v})=>{
   const src=sources[Number(selection)];
   const max=limit(src,outstanding);
   if(!src||Number(v.amountFen)<=0||Number(v.amountFen)>max)throw new CommandInputError('金额须大于零且不能超过本次可处理金额 '+yuan(max)+'。');
   if(src.targetDueOn&&src.targetDueOn!==v.targetDueOn)throw new CommandInputError('请核对应付明细已登记的到期日 '+src.targetDueOn+'。');
   const link=offset?{kind:'OFFSET',targetId:src.targetId,targetLineId:src.targetLineId,targetRevision:src.targetRevision,targetHash:src.targetHash}:
    {kind:'RETURN',paymentId:src.paymentId,paymentLineId:src.paymentLineId};
   return {...v,...link,statementHash:row.c04.statementHash,basisAt:bj(v.basisAt),executedAt:bj(v.executedAt)};
  }}/>;
}

function Editor(props:Context){
 const {row,path}=props;
 const request=useRef<AbortController|null>(null);
 const [options,set]=useState<Row>(),[error,fail]=useState<unknown>(),[loading,busy]=useState(false);
 useEffect(()=>{
  const clear=()=>{request.current?.abort();request.current=null;set(undefined);fail(undefined);busy(false);};
  window.addEventListener('admin-session-change',clear);
  return ()=>{window.removeEventListener('admin-session-change',clear);request.current?.abort();request.current=null;};
 },[]);
 const read=async()=>{
  if(request.current)return;
  const r=new AbortController();request.current=r;
  busy(true);fail(undefined);
  try{
   const data=await api.request<Row>(path+'/options',{signal:r.signal});
   if(request.current!==r)return;
   if(data.revision!==row.revision||data.statementHash!==row.c04.statementHash||data.availableFen!==row.c04.recoveryProgress.outstandingFen)
    throw Error('调减余额已变化，请刷新详情后核对。');
   set(data);
  }catch(e){if(request.current===r)fail(e);}
  finally{if(request.current===r){busy(false);request.current=null;}}
 };
 return <section className="c04-recovery-editor c04-start">
  <div className="c04-pair"><h4>处理调减</h4><strong>剩余 {yuan(row.c04.recoveryProgress.outstandingFen)}</strong></div>
  {!options&&<><p>返还关联原车实际付款。抵销仅限本合作商与原平台主体的应付明细。</p>
   {error?<ErrorNotice error={error} retry={read}/>:<button className="button primary" disabled={loading} onClick={read}>{loading?'正在核对…':'核对处理来源'}</button>}</>}
  {options&&<><p>已匹配 {options.returns.length} 笔原付款，{options.targets.length} 项可核对的应付明细。请按真实执行方式登记。</p>
   {!options.returns.length&&!options.targets.length&&<p>暂时没有可处理的来源。请核对原付款及已复核应付单。</p>}
   {!!options.returns.length&&<Entry {...props} sources={options.returns} offset={false}/>}
   {!!options.targets.length&&<Entry {...props} sources={options.targets} offset/>}
  </>}
 </section>;
}

export function RecoveryActions(props:Context){
 const {row,path,reload}=props,{recoveryProgress:p,recoveries}=row.c04;
 if(!p||!p.outstandingFen||!can('payments.read')||!can('settlements.read')||!Array.isArray(recoveries))return null;
 const entry=recoveries.at(-1),held=entry&&!entry.review;
 const blocked=row.feedback?.some((f:Row)=>f.status==='OPEN');
 const offset=held&&entry.kind==='OFFSET',label=offset?'抵销':'返还';
 const independent=held&&can('payments.review')&&!own(entry.recordedBy)&&!entry.uploaders.some((id:string)=>own(id));
 return <>
  <DetailSummary>
   {blocked&&<p className="c04-pending">请先核清调减异议，再登记或确认实际处理结果。</p>}
   {held&&<p className="c04-pending">待复核{label} {yuan(entry.amountFen)}，已包含在待处理余额中。请由其他人员核对依据和执行原件。</p>}
  </DetailSummary>
  {!blocked&&!held&&can('payments.record')&&<Editor key={row.id+'-'+row.revision} {...props}/>}
  {independent&&<DetailActions><Command label={'复核'+label} submitLabel="保存复核结果" path={path+'/'+encodeURIComponent(entry.id)+'/review'}
   note={'请核对'+label+'凭证 '+entry.reference+'、金额 '+yuan(entry.amountFen)+' 和实际执行时间。退回将保留原记录，不计入已处理。'}
   fields={[{...decision,choices:[{value:'APPROVE',label:'核实'+label},{value:'REJECT',label:'退回核查'}]},reason]}
   revision={row.revision} after={reload}
   build={v=>{
    if(blocked&&v.decision==='APPROVE')throw Error('请先核清结算异议。');
    return {...v,entryHash:entry.entryHash};
   }}/></DetailActions>}
 </>;
}
