import {useEffect,useState,type ReactNode} from 'react';
import {api} from './core';
import {rows,type Row} from './domain-ui';
import {ErrorNotice} from './ui';
import './partner-monthly-statement.css';

export const settlementBase='/admin/partner-settlements';
export const statementList=(ownerId:string)=>'#partner-settlements?ownerId='+encodeURIComponent(ownerId);
export const accountField=(accounts:Row[])=>({
 key:'accountVersionId',label:'已复核收款账户',kind:'select' as const,required:true,
 choices:accounts.map(a=>({value:a.id,label:a.accountName+' · '+a.bankName+' · 尾号 '+a.accountNumber.slice(-4)})),
});

type Props={ownerId:string;openLabel:string;trigger?:string;
 children:(accounts:Row[],onResult:(value:unknown)=>void)=>ReactNode};

export function DraftAccount(props:Props){
 return <Picker key={props.ownerId} {...props}/>;
}
function Picker({ownerId,openLabel,trigger,children}:Props){
 const owner=encodeURIComponent(ownerId);
 const [active,start]=useState(!trigger),[accounts,set]=useState<Row[]>(),[error,fail]=useState<unknown>();
 const [version,retry]=useState(0),[id,done]=useState('');
 useEffect(()=>{
  if(!active)return;
  const request=new AbortController();
  api.request(settlementBase+'/accounts/'+owner,{signal:request.signal})
   .then(data=>{if(!request.signal.aborted)set(rows(data).filter(a=>a.status==='APPROVED'&&a.ownerId===ownerId&&
    a.id&&a.accountName&&a.bankName&&typeof a.accountNumber==='string'&&a.accountNumber.length>=4));})
   .catch(e=>{if(!request.signal.aborted)fail(e);});
  return()=>request.abort();
 },[owner,version,ownerId,active]);
 if(!active)return <button type="button" className="button primary" onClick={()=>start(true)}>{trigger}</button>;
 if(id)return <div role="status" className="c04-receipt">草稿已保存<a className="button primary" href={statementList(ownerId)+'&record='+encodeURIComponent(id)+'&view=details'}>{openLabel}</a></div>;
 if(error)return <ErrorNotice error={error} retry={()=>{fail(undefined);retry(v=>v+1);}}/>;
 if(!accounts)return <small role="status">正在核对收款账户…</small>;
 if(!accounts.length)return <p>暂时没有通过复核的收款账户。请前往<a href={'#partner-settlements?record='+owner+'&view=accounts'}>收款账户</a>办理。</p>;
 return <>{children(accounts,value=>{const row=value as Row;if(row?.id&&row.status==='DRAFT')done(row.id);})}</>;
}
