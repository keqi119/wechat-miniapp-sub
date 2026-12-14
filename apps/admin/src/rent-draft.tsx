import {api} from './core';
import {Command} from './domain-ui';
import {hasPartnerCapability} from './partner-operations';
import {DraftAccount,accountField,settlementBase,statementList} from './partner-draft-account';
import {yuan} from './partner-fixed-rent-model';

export type Posting={state:'CLAIMED'|'CHECK'}|{state:'OPEN'|'ELIGIBLE';month:string};
export function validPosting(p:Posting){
 return !!p&&(p.state==='CHECK'||p.state==='CLAIMED'||
  ((p.state==='ELIGIBLE'||p.state==='OPEN')&&/^\d{4}-(0[1-9]|1[0-2])$/.test(p.month)));
}

type Item={assignmentId:string;agreementVersionId:string;vehicleId:string;sourceHash:string}&({month:number}|{quoteId:string;sceneKind:'SCENE'|'EXTENSION'}|{kind:'DESIGNATION'|'RETENTION'});
export function RentDraft({posting:p,ownerId,item,amount}:{posting:Posting;ownerId:string;item:Item;amount:number}){
 const can=(key:string)=>hasPartnerCapability(api.session?.user,'partner.'+key);
 if(!can('settlements.read'))return null;
 const ready=p.state==='ELIGIBLE',extra='kind' in item;
 const scene='quoteId' in item;
 const name=scene?(item.sceneKind==='EXTENSION'?'延期补差':'场景补差'):extra?(item.kind==='RETENTION'?'留用':'指定'):'月租';
 const submit=scene?{vehicleId:item.vehicleId,assignmentId:item.assignmentId,agreementVersionId:item.agreementVersionId,
  quoteId:item.quoteId,sourceHash:item.sourceHash}:item;
 const title=scene?name:extra?name+'租金':'基础月租';
 const label='编制'+name+'分成单';
 const explanation=p.state==='CHECK'?'请核对收款月份与原费用行，暂不能制单。':
  p.state==='CLAIMED'?'这笔' + title + '已制单。请在结算记录中查看进度。':
  p.state==='OPEN'?'收款月尚未结束，月末后可核对制单。':
  scene?'按本次报价单独制单。仅计核定补差，交接记录与实收凭证将自动关联。':
  extra?'系统将关联本次'+name+'的确认与交接记录，按已核定租金归集。':
   '将合并本车在该服务月同一约定下的全部时段。原账单、收款与交接凭证自动关联。';
 return <section className="c04-start rent-draft">
  <div className="c04-start-heading">
   <h4>{'month' in p?'收款月 '+p.month+'　·　':title+'　·　'}{ready?'拟结 '+yuan(amount):p.state==='CLAIMED'?'已制单':'待核对'}</h4>
   <a href={statementList(ownerId)}>查看结算记录</a>
  </div>
  <p>{explanation}</p>
  {ready&&can('settlements.write')&&(can('accounts.read')?
   <DraftAccount ownerId={ownerId} trigger={label} openLabel="打开分成草稿">
    {(accounts,onResult)=><Command label={label} submitLabel="生成分成草稿" initiallyOpen triggerTone="primary"
     note="仅生成草稿。双方确认并通过独立复核后，另行办理付款。"
     path={settlementBase+'/owners/'+encodeURIComponent(ownerId)+(scene?'/scene-rent':extra?'/additional-rent':'/base-rent')} revision={0}
     fields={[accountField(accounts)]} build={v=>({accountVersionId:v.accountVersionId,items:[submit]})} onResult={onResult}/>}
   </DraftAccount>:<small>需要查看收款账户的权限才能选择已复核账户。</small>)}
 </section>;
}
