import {useCallback,useEffect,useRef} from 'react';
import {api,money} from '../core';
import {ErrorNotice} from '../ui';
import type {PricingVersion} from '../luxury-product-publishing';
import {mainCarTerms,validTermFees,type TermMonthlyFees} from './term-pricing';
import {useRead,type Execute} from './workspace';
import './maincar-release.css';

type Blocker={code:string;message:string};
const actions={KEEP:'沿用履约方案',CREATE:'新增并启用方案',PUBLISH:'启用已有草稿',BLOCKED:'不可启用'};
type Plan={
 productId:string;productVersionId:string;priceVersion:number;priceStatus:string;revision:number;planHash:string;
 baseId:string;baseVersion:number;baseStatus:string;append:boolean;visible:boolean;title:string;canPublish:boolean;
 termMonthlyFees:TermMonthlyFees;termDepositAmounts:TermMonthlyFees;allowedModels:number|null;
 documents:string[];sceneModels:string[];conditionStandard:string;specialRestrictions?:string;
 blockers:Blocker[];vehicles:{id:string;title?:string;plateNumber?:string;action:keyof typeof actions;blockers:Blocker[]}[];
};

export function ReleaseReview({source,locked,close,execute}:{
 source:PricingVersion;locked:boolean;close:()=>void;execute:Execute;
}){
 const ref=useRef<HTMLDialogElement>(null),path='/admin/luxury/maincar-releases/'+encodeURIComponent(source.id);
 useEffect(()=>{
  const dialog=ref.current!;
  dialog.showModal();
  return ()=>dialog.close();
 },[]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const plan=await api.request<Plan>(path,{permission:'luxury.read',signal,cache:'no-store'});
  if(plan.productId!==source.productId||plan.productVersionId!==source.id||plan.revision!==source.revision||
    plan.priceStatus!==source.status||plan.priceVersion!==source.version||!plan.baseId||
    !/^[a-f0-9]{64}$/.test(plan.planHash)||typeof plan.visible!=='boolean'||!validTermFees(plan.termMonthlyFees)||
    !mainCarTerms.every(n=>plan.termMonthlyFees[n]===source.termMonthlyFees?.[n]&&Number.isSafeInteger(plan.termDepositAmounts?.[n])&&
     plan.termDepositAmounts[n]===source.termDepositAmounts?.[n])||!Array.isArray(plan.vehicles)||!Array.isArray(plan.blockers)||
    !Array.isArray(plan.documents)||!Array.isArray(plan.sceneModels))throw Error('定价或方案已变化，请刷新工作台后重新预览。');
  return plan;
 },[source,path]);
 const {value:plan,error,retry}=useRead(load);
 const ready=!locked&&plan?.canPublish===true&&!plan.blockers.length&&!!plan.vehicles.length&&
  plan.vehicles.every(v=>v.id&&['PUBLISH','KEEP','CREATE'].includes(v.action)&&v.blockers?.length===0);
 function publish(){
  if(!plan||!ready)return;
  close();
  void execute({path,body:{revision:plan.revision,planHash:plan.planHash},label:'发布主驾新版',
   readPath:'/admin/luxury/maincar-offers',source:true,
   release:{productId:plan.productId,versionId:plan.productVersionId,vehicleIds:plan.vehicles.map(v=>v.id)},
   relatedReads:['/admin/products/'+encodeURIComponent(plan.productId)]});
 }
 return <dialog className="lc-release" ref={ref} aria-label="确认发布新版" onCancel={e=>{e.preventDefault();close();}}>
  <header><h2>确认发布新版</h2><span>第 {source.version} 版定价</span></header>
  <div className="lc-release-main">
   {error?<><ErrorNotice error={error}/><button className="button" onClick={retry}>重新核对</button></>:!plan?
    <p role="status">正在核对定价、商品和实车…</p>:<>
    <h3>{plan.title}</h3>
    <div className="lc-release-impact">
     <span>{plan.append?'沿用第 '+plan.baseVersion+' 版商品'+(plan.baseStatus==='DRAFT'?'草稿':'')+'配置并追加新版':'发布第 '+plan.baseVersion+' 版商品草稿'}</span>
     <strong data-visible={plan.visible}>{plan.visible?'发布后对客展示':'保留下架状态'}</strong>
    </div>
    <table aria-label="本次发布价格"><thead><tr><th>周期</th><th>月费</th><th>履约保证金</th><th>首月合计</th></tr></thead>
     <tbody>{mainCarTerms.map(n=><tr key={n}><td>{n} 个月</td><td>{money(plan.termMonthlyFees[n])}</td>
      <td>{money(plan.termDepositAmounts[n])}</td><td>{money(plan.termMonthlyFees[n]+plan.termDepositAmounts[n])}</td></tr>)}</tbody>
    </table>
    <h3>履约车辆 · {plan.vehicles.length} 台</h3>
    {plan.vehicles.map(row=><div key={row.id} className="lc-release-row">
     <span>{row.title||'待核对车辆'} {row.plateNumber}</span><b>{actions[row.action]}</b>
     {row.blockers.map(msg=><p role="alert" key={msg.code}>{msg.message}</p>)}
    </div>)}
    <details><summary>换用范围与文书 · {plan.allowedModels===null?'待核对':plan.allowedModels+' 个车型'}</summary>
     <p>{plan.sceneModels.join('、')||'仅限主驾'}</p><p>车况标准　{plan.conditionStandard}</p>
     <p>使用限制　{plan.specialRestrictions||'待核对'}</p>
     {plan.documents.map((value,i)=><p key={i}>{value}</p>)}
    </details>
    {plan.blockers.map(msg=><p role="alert" key={msg.code}>{msg.message}</p>)}
    <p className="lc-release-note">{plan.priceStatus==='DRAFT'?'本次同时启用定价草稿。':'本次使用已发布的定价。'}旧定价的启用状态、已签订单和平台交易开关保持不变。发布失败时，线上版本保持不变。</p>
   </>}
  </div>
  <footer><button type="button" className="button" onClick={close}>取消</button>
   <button type="button" className="button primary" onClick={publish} disabled={!ready}>确认发布新版</button></footer>
 </dialog>;
}
