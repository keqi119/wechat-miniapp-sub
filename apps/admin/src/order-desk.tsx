import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft} from 'lucide-react';
import {api,can,money,type Session} from './core';
import {ErrorNotice,Loading} from './ui';
import {lineLabels,orderHome} from './order-line-navigation';
import {orderAccess} from './maincar-order-model';
import {MainCarOrderPanel,DrawApplications} from './maincar-order-desk';
import {MainCarApplicationsPage} from './luxury/applications';
import {LuxuryOperationsPage} from './luxury-operations';
import {deskLocation,deskTarget,readPage,type DeskRow} from './order-desk-model';
import {DeskRecord} from './order-desk-context';
import {DeskList,deskPath,StageChip} from './order-desk-list';
import {processReturnTarget,returnToProcess} from './process-navigation';

type Props={user:Session['user'];hash:string;renderResource:(name:'applications'|'orders',record:string,updated:()=>void)=>ReactNode};
type Location=NonNullable<ReturnType<typeof deskLocation>>;
export function OrderDesk(props:Props){
 const loc=deskLocation(props.hash);
 if(!loc||loc.invalid)return <p role="alert">订单链接无效，请从左侧选择订阅产品线。</p>;
 return loc.lookup?<Focused key={loc.lookup} {...props} loc={loc} lookup={loc.lookup}/>:
  <DeskList key={props.hash} user={props.user} line={loc.line}/>;
}

function Focused({loc,lookup,user,hash,renderResource}:Props&{loc:Location;lookup:string}){
 const [row,setRow]=useState<DeskRow>();
 const [error,fail]=useState<unknown>();
 const [revision,bump]=useState(0);
 const refresh=useCallback(()=>bump(n=>n+1),[]);
 const last=useRef('');
 const changed=useCallback((state:string)=>{
  if(last.current&&state!==last.current)refresh();
  last.current=state;
 },[refresh]);
 useEffect(()=>{
  const ctrl=new AbortController();
  let busy=false,done=false;
  const read=async()=>{
   if(busy||done||ctrl.signal.aborted)return;
   busy=true;
   try{
    const result=await api.request(deskPath+'?lookup='+encodeURIComponent(lookup),{signal:ctrl.signal,permission:'orders.read'});
    if(ctrl.signal.aborted)return;
    const item=readPage(result,{lookup}).items[0];
    if(!item)throw Error('未查到当前账号可查看的订单，请核对业务编号或联系管理员。');
    done=item.stage==='closed';
    setRow(item);fail(undefined);
   }catch(e){if(!ctrl.signal.aborted)fail(e);}finally{busy=false;}
  };
  void read();
  const timer=window.setInterval(()=>{if(!document.hidden)void read();},30000);
  const focus=()=>{if(!document.hidden)void read();};
  document.addEventListener('visibilitychange',focus);
  return()=>{ctrl.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',focus);};
 },[lookup,revision]);

 const canonical=row?deskTarget(row,hash):'';
 useEffect(()=>{
  if(!canonical||canonical===hash||hash!==window.location.hash||error)return;
  window.history.replaceState(window.history.state,'',canonical);
  window.dispatchEvent(new Event('process-location'));
 },[canonical,hash,error]);
 const back=<a className="od-back" href={'#'+orderHome(row?.line||loc.line)}><ArrowLeft size={15}/>返回订单列表</a>;
 if(error)return <div>{back}<ErrorNotice error={error} retry={refresh}/></div>;
 if(!row||canonical!==hash)return <Loading label="正在核对订单编号与来源"/>;
 const {source,orderId,applicationId}=row;
 const view=loc.params.get('view');
 const permission=(name:string)=>can(user.permissions,name);
 const directAccess=orderAccess(user.role,user.permissions);
 const direct=source==='direct'&&directAccess.read;
 const current=!view||view==='current'||(!orderId&&view!=='quote');
 const original=!orderId&&applicationId&&permission('applications.read')&&(source==='maincar'||source==='legacy'||source==='draw');
 const quote=!!original&&view!==null&&view!=='current';
 const title=orderId&&orderId!==row.number?'订单号 '+orderId:'';
 const origin=applicationId&&applicationId!==row.number?'原申请号 '+applicationId:'';
 const labels=[origin,title].filter(Boolean);
 const focus=direct&&current;
 const native=!!orderId&&!focus;
 const link=(name:string,key:string)=><a className="od-jump" href={deskTarget(row,hash,key)}>{name}</a>;
 function detail(item:DeskRow){
  if(native&&orderId)return renderResource('orders',orderId,refresh);
  if(focus)return <MainCarOrderPanel id={item.number} access={directAccess} changed={changed}/>;
  if((quote||source==='application')&&applicationId&&permission('applications.read'))return renderResource('applications',applicationId,refresh);
  if(permission('luxury.read')&&['ADMIN','OPERATIONS'].includes(user.role||'')){
   if(source==='maincar')return <MainCarApplicationsPage embedded/>;
   if(source==='draw')return <DrawApplications user={user} record={item.number}/>;
   if(source==='legacy')return <LuxuryOperationsPage view="applications" record={item.number}/>;
  }
  return <p role="alert">当前岗位无权办理本单，请联系有权限的运营人员。</p>;
 }
 return <div className={'od-detail'+(native?' od-formal':'')} data-line={row.line}>
  <header className="od-detail-header">
   {back}
   {processReturnTarget(hash)&&<button className="text-button" type="button" onClick={()=>returnToProcess(user.id)}>返回上一步</button>}
   <div className="od-key">
    <span>{lineLabels[row.line]}</span><strong>{row.number}</strong>
    {labels.length>0&&<small>{labels.join(' · ')}</small>}
   </div>
   {!orderId&&!focus&&<span className="od-early">{[row.customer||'客户待核对',row.packageName||row.vehicle||'待确认',row.months?row.months+' 个月':'',row.monthlyFeeAmount!==null?money(row.monthlyFeeAmount)+' / 月':''].filter(Boolean).join(' · ')}</span>}
   {!focus&&<StageChip row={row}/>}
   {original&&link(quote?'原申请资料':source==='draw'?'资质与方案审核':'办理报价',quote?'current':'quote')}
   {direct&&native&&link('当前办理','current')}
   {direct&&orderId&&focus&&<div className="od-related">
    {permission('contracts.read')&&link('合同与签署','contracts')}
    {permission('bills.read')&&link('账单与支付','funds')}
    {permission('handovers.read')&&link('车辆交接','handover')}
    {link('订单概览','overview')}
   </div>}
  </header>
  <DeskRecord.Provider value={row}><div className="od-body">{detail(row)}</div></DeskRecord.Provider>
 </div>;
}
