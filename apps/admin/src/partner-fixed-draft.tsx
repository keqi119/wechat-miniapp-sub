import {useEffect,useState} from 'react';
import {api} from './core';
import {Command,rows,type Row} from './domain-ui';
import {attachment} from './partner-finance-evidence';
import {hasPartnerCapability} from './partner-operations';
import {ErrorNotice} from './ui';
import {previewBody,yuan,type Inputs,type Identity,type Result} from './partner-fixed-rent-model';
import './partner-monthly-statement.css';

const base='/admin/partner-settlements';
export function FixedDraft({result,identity,draft}:{result:Result;identity:Identity;draft:Inputs}){
 const {ownerId}=identity,r=result.calculation;
 const can=(key:string)=>hasPartnerCapability(api.session?.user,'partner.'+key);
 if(!r.completeMonth||!r.coveredMs||!can('settlements.read')||!can('settlements.write'))return null;
 const list='#partner-settlements?ownerId='+encodeURIComponent(ownerId);
 return <section className="c04-start">
  <div className="c04-start-heading"><h4>月度对账</h4><a href={list}>查看结算记录</a></div>
  <p>本车 {r.month} 可编制 {yuan(r.payableFen)} 的保底草稿。{r.reviewMs?'待核部分另列。':''}双方确认并通过财务复核后才能办理付款。</p>
  {can('accounts.read')?<DraftCommand identity={identity} list={list} digest={result.digest} draft={draft}/>:<small>需要查看收款账户的权限才能选择已复核账户。</small>}
 </section>;
}

function DraftCommand({identity,digest,draft,list}:{identity:Identity;digest:string;draft:Inputs;list:string}){
 const owner=encodeURIComponent(identity.ownerId);
 const [accounts,set]=useState<Row[]>(),[error,fail]=useState<unknown>(),[version,retry]=useState(0),[id,done]=useState('');
 useEffect(()=>{
  const request=new AbortController();
  api.request(base+'/accounts/'+owner,{signal:request.signal})
   .then(data=>{if(!request.signal.aborted)set(rows(data).filter(a=>a.status==='APPROVED'&&(!a.ownerId||a.ownerId===identity.ownerId)));})
   .catch(e=>{if(!request.signal.aborted)fail(e);});
  return()=>request.abort();
 },[owner,version,identity.ownerId]);
 if(id)return <div role="status" className="c04-receipt">草稿已保存<a className="button primary" href={list+'&record='+encodeURIComponent(id)}>打开月结草稿</a></div>;
 if(error)return <ErrorNotice error={error} retry={()=>{fail(undefined);retry(v=>v+1);}}/>;
 if(!accounts)return <small role="status">正在核对收款账户…</small>;
 if(!accounts.length)return <p>暂时没有通过复核的收款账户。请前往<a href={'#partner-settlements?record='+owner+'&view=accounts'}>收款账户</a>办理。</p>;
 return <Command label="编制保底月结单" triggerTone="primary" submitLabel="生成月结草稿" revision={0}
   path={base+'/owners/'+owner+'/fixed-rent'} fields={[
    {key:'accountVersionId',label:'已复核收款账户',kind:'select',required:true,choices:accounts.map(a=>({
     value:a.id,label:a.accountName+' · '+a.bankName+' · 尾号 '+a.accountNumber.slice(-4)}))},
    {...attachment(identity.ownerId,'SETTLEMENT'),label:'供车与停供凭证',hint:'请核对投放、退出及停供记录，上传对应交接单和责任认定等原件。'},
   ]} build={({accountVersionId,evidenceFileIds})=>({accountVersionId,items:[{input:previewBody(identity,draft),previewDigest:digest,evidenceFileIds}]})}
   onResult={value=>{const row=value as Row;if(row?.id&&row.status==='DRAFT')done(row.id);}}/>;
}
