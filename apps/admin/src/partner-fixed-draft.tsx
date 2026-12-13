import {DraftAccount,accountField,settlementBase as base,statementList} from './partner-draft-account';
import {api} from './core';
import {Difference} from './fixed-adjustment';
import {Command,reason,textField} from './domain-ui';
import {attachment} from './partner-finance-evidence';
import {hasPartnerCapability} from './partner-operations';
import {previewBody,yuan,type Inputs,type Identity,type Result,type Correction} from './partner-fixed-rent-model';
import './partner-monthly-statement.css';

export function FixedDraft({result,identity,draft,correction}:{result:Result;identity:Identity;draft:Inputs;correction?:Correction}){
 const {ownerId}=identity,r=result.calculation;
 const can=(key:string)=>hasPartnerCapability(api.session?.user,'partner.'+key);
 if(!r.completeMonth||(!r.coveredMs&&!correction)||!can('settlements.read')||!can('settlements.write'))return null;
 const list=statementList(ownerId);
 return <section className="c04-start">
  <div className="c04-start-heading"><h4>{correction?'更正前后对照':'月度对账'}</h4><a href={list}>查看结算记录</a></div>
  {correction?<div className="c04-adjustment-preview" aria-live="polite">
   <Difference previous={correction.previousFen} updated={r.payableFen}/>
   <p>只对差额制单。原对账单、双方确认及已付款记录均保留。{r.reviewMs?'剩余待核时段未计入。':''}</p>
  </div>:<p>本车 {r.month} 可编制 {yuan(r.payableFen)} 的保底草稿。{r.reviewMs?'待核部分另列。':''}双方确认并通过财务复核后才能办理付款。</p>}
  {can('accounts.read')?<DraftCommand identity={identity} digest={result.digest} draft={draft} correction={correction}/>:<small>需要查看收款账户的权限才能选择已复核账户。</small>}
 </section>;
}

function DraftCommand({identity,digest,draft,correction}:{identity:Identity;digest:string;draft:Inputs;correction?:Correction}){
 const owner=encodeURIComponent(identity.ownerId);
 return <DraftAccount ownerId={identity.ownerId} openLabel={correction?'打开更正草稿':'打开月结草稿'}>
  {(accounts,onResult)=><Command label={correction?'编制更正单':'编制保底月结单'} triggerTone="primary"
   submitLabel={correction?'生成更正草稿':'生成月结草稿'} revision={correction?.revision??0}
   path={correction?base+'/'+encodeURIComponent(correction.id)+'/fixed-adjustment':base+'/owners/'+owner+'/fixed-rent'} fields={[
    ...(correction?[{key:'occurredOn',label:'新事实发生日期',kind:'date' as const,required:true},
     textField('documentNumber','新事实凭证编号'),{...reason,label:'差异与更正原因',hint:'请说明新事实、责任依据和变化的时段。'}]:[]),
    accountField(accounts),
    {...attachment(identity.ownerId,'SETTLEMENT'),label:correction?'新事实原件':'供车与停供凭证',hint:correction?'至少上传一份新增凭证。双方确认原件在提交后另行登记。':'请核对投放、退出及停供记录，上传对应交接单和责任认定等原件。'},
   ]} build={values=>{
    const source={input:previewBody(identity,draft),previewDigest:digest};
    if(correction)return {...values,...source,originalLineId:correction.originalLineId,statementHash:correction.statementHash};
    return {accountVersionId:values.accountVersionId,items:[{...source,evidenceFileIds:values.evidenceFileIds}]};
   }}
   onResult={onResult}/>}
 </DraftAccount>;
}
