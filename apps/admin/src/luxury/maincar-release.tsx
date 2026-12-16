import {useCallback,useEffect,useRef,useState} from 'react';
import {api,money} from '../core';
import {ErrorNotice} from '../ui';
import type {Model,Offer} from './models';
import type {PricingVersion} from '../luxury-product-publishing';
import {mainCarTerms,validTermFees,type TermMonthlyFees} from './term-pricing';
import {useRead,type Execute} from './workspace';
import './maincar-release.css';

type Blocker={code:string;message:string};
const actions={KEEP:'沿用履约方案',CREATE:'新增并启用方案',PUBLISH:'启用已有草稿',BLOCKED:'不可启用'};
type StockMode='SELECTED'|'MODEL';
type Plan={
 stockMode?:StockMode;skipped?:{id:string;title?:string;plateNumber?:string;blockers:Blocker[]}[];
 productId:string;productVersionId:string;priceVersion:number;priceStatus:string;revision:number;planHash:string;
 baseId:string;baseVersion:number;baseStatus:string;append:boolean;visible:boolean;title:string;canPublish:boolean;
 termMonthlyFees:TermMonthlyFees;termDepositAmounts:TermMonthlyFees;allowedModels:number|null;
 documents:string[];sceneModels:string[];conditionStandard:string;specialRestrictions?:string;
 blockers:Blocker[];vehicles:{id:string;title?:string;plateNumber?:string;action:keyof typeof actions;blockers:Blocker[]}[];
};

function ReleaseYears({source,offers,baseId,models}:{source:PricingVersion;offers:Offer[];baseId:string;models?:Model[]}){
 const base=offers.find(o=>o.id===baseId);
 const label=(ids:string[])=>{
  const years=ids.map(id=>models?.find(m=>m.id===id)?.modelYear);
  if(!years.length||years.some(year=>!year))return '';
  return years.sort((a,b)=>a!-b!).join('、')+' 款';
 };
 const years=base?.yearMin&&base.yearMax?(base.yearMin===base.yearMax?base.yearMin:base.yearMin+'–'+base.yearMax)+' 款':'';
 const offerLabel=base&&(label(base.modelDefinitionIds)||years);
 const extra=base&&source.modelDefinitionIds.some(id=>!base.modelDefinitionIds.includes(id));
 return <div className="lc-release-note">
  <div>定价适用年款　{label(source.modelDefinitionIds)||'请在定价与里程核对'}</div>
  <div>商品承诺年款　{offerLabel||'请在履约与换用核对'}</div>
  {extra&&<strong>新增年款未纳入本次商品。若也要对客展示，请先在「履约与换用」调整商品年款。</strong>}
 </div>;
}

export function ReleaseReview({source,locked,close,execute,offers,models}:{
 offers:Offer[];models?:Model[];
 source:PricingVersion;locked:boolean;close:()=>void;execute:Execute;
}){
 const [stockMode,changeMode]=useState<StockMode>();
 const ref=useRef<HTMLDialogElement>(null),path='/admin/luxury/maincar-releases/'+encodeURIComponent(source.id);
 useEffect(()=>{
  const dialog=ref.current!;
  dialog.showModal();
  return ()=>dialog.close();
 },[]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const plan=await api.request<Plan>(stockMode?path+'?stockMode='+stockMode:path,{permission:'luxury.read',signal,cache:'no-store'});
  if(stockMode&&plan.stockMode!==stockMode||plan.stockMode!==undefined&&(!['SELECTED','MODEL'].includes(plan.stockMode)||!Array.isArray(plan.skipped))||
    plan.productId!==source.productId||plan.productVersionId!==source.id||plan.revision!==source.revision||
    plan.priceStatus!==source.status||plan.priceVersion!==source.version||!plan.baseId||
    !/^[a-f0-9]{64}$/.test(plan.planHash)||typeof plan.visible!=='boolean'||!validTermFees(plan.termMonthlyFees)||
    !mainCarTerms.every(n=>plan.termMonthlyFees[n]===source.termMonthlyFees?.[n]&&Number.isSafeInteger(plan.termDepositAmounts?.[n])&&
     plan.termDepositAmounts[n]===source.termDepositAmounts?.[n])||!Array.isArray(plan.vehicles)||!Array.isArray(plan.blockers)||
    !Array.isArray(plan.documents)||!Array.isArray(plan.sceneModels))throw Error('定价或方案已变化，请刷新工作台后重新预览。');
  return plan;
 },[source,path,stockMode]);
 const {value:plan,error,retry}=useRead(load);
 const ready=!locked&&plan?.canPublish===true&&!plan.blockers.length&&!!plan.vehicles.length&&
  plan.vehicles.every(v=>v.id&&['PUBLISH','KEEP','CREATE'].includes(v.action)&&v.blockers?.length===0);
 function publish(){
  if(!plan||!ready)return;
  close();
  void execute({path,body:{revision:plan.revision,planHash:plan.planHash,...(plan.stockMode?{stockMode:plan.stockMode}:{})},label:'发布主驾新版',
   readPath:'/admin/luxury/maincar-offers',source:true,
   release:{stockMode:plan.stockMode,productId:plan.productId,versionId:plan.productVersionId,vehicleIds:plan.vehicles.map(v=>v.id)},
   relatedReads:['/admin/products/'+encodeURIComponent(plan.productId)]});
 }
 return <dialog className="lc-release" ref={ref} aria-label="确认发布新版" onCancel={e=>{e.preventDefault();close();}}>
  <header><h2>确认发布新版</h2><span>定价第 {source.version} 版</span></header>
  <div className="lc-release-main">
   {error?<><ErrorNotice error={error}/><button className="button" onClick={retry}>重新核对</button></>:!plan?
    <p role="status">正在核对定价、商品和实车…</p>:<>
    <div className="lc-governance">对客商品名</div>
    <h3 className="lc-good-name">{plan.title}</h3>
    <div className="lc-good-name lc-governance">内部定价方案 · {source.name}</div>
    <div className="lc-release-impact">
     <span>{plan.append?'沿用第 '+plan.baseVersion+' 版商品'+(plan.baseStatus==='DRAFT'?'草稿':'')+'配置并追加新版':'发布第 '+plan.baseVersion+' 版商品草稿'}</span>
     <strong data-visible={plan.visible}>{plan.visible?'发布后对客展示':'保留下架状态'}</strong>
    </div>
    <ReleaseYears source={source} models={models} offers={offers} baseId={plan.baseId}/>
    <table aria-label="本次发布价格"><thead><tr><th>周期</th><th>月费</th><th>履约保证金</th><th>首月合计</th></tr></thead>
     <tbody>{mainCarTerms.map(n=><tr key={n}><td>{n} 个月</td><td>{money(plan.termMonthlyFees[n])}</td>
      <td>{money(plan.termDepositAmounts[n])}</td><td>{money(plan.termMonthlyFees[n]+plan.termDepositAmounts[n])}</td></tr>)}</tbody>
    </table>
    {plan.stockMode&&<div className="lc-stock-policy">
     <label>履约车辆范围<select disabled={locked} value={plan.stockMode} onChange={e=>changeMode(e.target.value as StockMode)}>
      <option value="SELECTED">沿用商品关联车辆</option>
      <option value="MODEL">按车型自动匹配</option>
     </select></label>
     <p>{plan.stockMode==='MODEL'?'按约定年款匹配已授权共享的合格实车，保留停供、隐藏及人工排除。':'只核对该商品已选择的车辆。需要纳入更多同车型车源时，可改为按车型自动匹配。'}</p>
    </div>}
    <h3>履约车辆 · {plan.vehicles.length} 台</h3>
    {plan.vehicles.map(row=><div key={row.id} className="lc-release-row">
     <span>{row.title||'待核对车辆'} {row.plateNumber}</span><b>{actions[row.action]}</b>
     {row.blockers.map(msg=><p role="alert" key={msg.code}>{msg.message}</p>)}
    </div>)}
    {!!plan.skipped?.length&&<details className="lc-stock-omitted">
     <summary>未纳入 · {plan.skipped.length} 台</summary>
     {plan.skipped.map(car=><p key={car.id}>{car.plateNumber||car.title||'待核对车辆'} · {car.blockers.map(row=>row.message).join('、')}</p>)}
    </details>}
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
