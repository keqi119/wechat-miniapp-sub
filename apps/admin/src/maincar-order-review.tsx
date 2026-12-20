import {useState} from 'react';
import {beijingSecond,coverageRange} from './luxury/stock-status';
import {resourceHref} from './modules/navigation';
import {CustomerProfilePanel} from './customer-profile';
import {qualificationValidityLabel} from './qualification-validity';
import {bands,fields,initialReview,needsDocuments,reviewProblems,reviewPayload,root,type DirectOrder,type Review,type Decision} from './maincar-order-model.ts';

export type Execute=(title:string,description:string,command:(key:string)=>{path:string;body:object})=>Promise<void>;
const policyTypes:Record<string,string>={COMPULSORY_TRAFFIC:'交强险',COMPULSORY:'交强险',COMMERCIAL:'商业险',COMMERCIAL_AUTO:'商业险',TRAFFIC_COMPULSORY:'交强险'};
function Validity({doc,title,value,change}:{doc:'identity'|'drivingLicense';title:string;value:Review;change:(change:Partial<Review>)=>void}){
 const mode=`${doc}Validity` as const,expires=`${doc}ExpiresAt` as const;
 return <label>{title}有效期至<span className="mc-valid">
  <input type="date" disabled={value[mode]==='long-term'} value={value[mode]==='long-term'?'':value[expires]}
    onChange={e=>change({[expires]:e.target.value})}/>
  <span><input aria-label={title+'长期有效'} type="checkbox" checked={value[mode]==='long-term'} onChange={e=>change({[mode]:e.target.checked?'long-term':'fixed'})}/> 长期</span>
 </span></label>;
}
export function MainCarReview({row,busy,write,execute}:{row:DirectOrder;busy:boolean;write:boolean;execute:Execute}){
 const c=row.checks!,p=c.qualification,car=c.stock;
 const [form,set]=useState(()=>initialReview(row));
 const change=(patch:Partial<Review>)=>set(old=>({...old,...patch}));
 const needs=needsDocuments(c),problems=reviewProblems(row),waiting=row.phase==='NEEDS_INFO';
 const limited=c.signingReview&&!c.transactions;
 const decide=(decision:Decision)=>{
  const approve=decision==='APPROVED';
  const label=approve?'审核通过并发起签约':decision==='REJECTED'?'拒绝订单':'退回补充资料';
  const summary=approve?(limited?'订单 '+row.number+' 将向签署方发出真实签约请求。仅限本单，收付款仍未开放。请确认资料均已核对。':'将按本单已选车辆、价格和保单记录自动发起正式签约。请确认资料均已核对。'):
   (decision==='REJECTED'?'将结束订单并释放车辆预留。':'客户可在原单补充资料，预留截止时间不变。')+'\n客户将看到「'+form.reason.trim()+'」';
  return execute(label,summary,key=>({path:root+'/'+row.id+'/review',body:reviewPayload(row,decision,form,key)}));
 };
 function ack(field:'identityChecked'|'drivingQualificationChecked'|'customerPresented',label:string){
  return <label className="mc-check"><input type="checkbox" checked={form[field]} onChange={e=>change({[field]:e.target.checked})}/>{label}</label>;
 }
 return <>
  {limited&&<div role="alert" className="mc-alert"><strong>仅本单可发起真实签约</strong>　审核通过将通知签署方。平台交易与收付款仍未开放。</div>}
  {problems.length>0&&<div role="status" className="mc-alert"><strong>签约前待处理</strong><ul>{problems.map(p=><li key={p}>{p}</li>)}</ul></div>}
  <div className="mc-columns">
   <section className="mc-box">
    <h3>实名与驾驶资质 <small>{c.realName?'已实名':'待核验'} · {c.qualified?'资格有效':p?.status==='SUBMITTED'?'待复核':'待核对证件'}</small></h3>
    <div className="mc-text">驾龄 {c.drivingYears??'—'} 年　{p?<>驾驶证有效期 {qualificationValidityLabel(p.licenseExpires,p.licenseLongTerm)}</>:'请核对两面身份证及驾驶证'}</div>
    <details className="mc-dossier"><summary>核对客户资料与证件原件</summary>
      <CustomerProfilePanel resource="orders" recordId={row.id} refreshKey={c.profileHash} inspectOnly/>
    </details>
    <fieldset disabled={busy||!write||waiting}>
     {needs&&<div className="mc-pair">
       <Validity doc="identity" title="身份证" value={form} change={change}/>
       <Validity doc="drivingLicense" title="驾驶证" value={form} change={change}/>
     </div>}
     {ack('identityChecked','已核对本人身份和证件')}{ack('drivingQualificationChecked','驾驶资质及证件有效期符合要求')}
     <h3>信用核验 <small>{c.credit.authorized?'已单独授权 · 第 '+c.credit.version+' 版':row.creditDecision==='WITHDRAW'?'已撤回授权':'未取得有效授权'}</small></h3>
     {c.credit.authorized?<><label>本人出示的信用档位
       <select value={form.band} onChange={e=>change({band:e.target.value})}>
         <option value="">核验后选择档位</option>{bands.map(([v,t])=><option value={v} key={v}>{t}</option>)}
       </select></label>
       {ack('customerPresented','已当面核对客户本人主动出示的页面')}
       <p className="mc-text">仅记录档位，不留分数或截图。核验结果不改变本单保证金。</p>
       {['LT650','UNVERIFIABLE'].includes(form.band)&&<div className="mc-alert">需进一步人工复核，暂不能发起签约。</div>}
     </>:<p className="mc-text">请联系客户安排人工处理。未授权前不可核验信用或代为同意。</p>}
    </fieldset>
   </section>
   <section className="mc-box">
    <h3>实车与履约 <small>{car.available?'首月可履约':'待核实'}</small></h3>
    <div className="mc-line"><a href={'#vehicles?record='+encodeURIComponent(row.vehicle.id)}>{car.plateNumber||'车辆档案'}</a><span>{car.city} · {car.year} 款 · {car.mileageKm.toLocaleString()} 公里</span></div>
    <div className="mc-line">供车方　{car.ownerName||'待核实'}</div>
    <h3>保险与披露 <small>{c.insurance.checked===false?'未核实':c.insurance.covered?'覆盖首月':'待核对'}</small></h3>
    {c.insurance.currentValid===true&&<div className="mc-line">当前保险有效</div>}
    {c.insurance.startsAt&&<div className="mc-text">首月核验　{coverageRange(c.insurance)}</div>}
    {!c.insurance.covered&&<a href={resourceHref('vehicles',row.vehicle.id,'insurance')}>核对保单与披露附件</a>}
    {c.insurance.policies.map(policy=><div key={policy.id} className="mc-policy">
     <strong>{policy.kinds?.join('、')||policyTypes[policy.policyType]||'车辆保险'} · {policy.insurerSnapshot}</strong>　{policy.policyNumberSnapshot}　{policy.version&&<>第 {policy.version} 版</>} {policy.fileCount&&<>· 本车附件 {policy.fileCount} 份</>}
     <div>{beijingSecond(policy.startAt)} 至 {beijingSecond(policy.endAt)}（北京时，截止时刻不含）</div>
    </div>)}
    <p className="mc-text">签前保险信息从本车保单自动带入。交车时按实车和交付时点重新核验，由客户在电子交接单中查看保单并确认接收。</p>
   </section>
  </div>
  {write&&!waiting&&<section className="mc-box">
    <h3>签约信息 <small>沿用下单时锁定的车辆和三档中的所选价格</small></h3>
    <fieldset className="mc-pair" disabled={busy}>
     <label>客户合同地址<input maxLength={1000} value={form.customerAddress} onChange={e=>change({customerAddress:e.target.value})}/></label>
     <label>约定交付安排<input maxLength={1000} value={form.handoverArrangement} onChange={e=>change({handoverArrangement:e.target.value})} placeholder="与客户核实的交车时间、地点及方式"/></label>
    </fieldset>
    <fieldset className="mc-trio" disabled={busy}>
      {fields.map(([k,label])=><label key={k}>{label}<input maxLength={500} value={form[k]} onChange={e=>change({[k]:e.target.value})}/></label>)}
    </fieldset>
  </section>}
  {write&&<section className="mc-box mc-decision">
   <label>退回或拒绝原因（客户可见）<input maxLength={600} disabled={busy} placeholder="通过时留空。退回时说明需补充的资料，勿填写敏感信息。" value={form.reason} onChange={e=>change({reason:e.target.value})}/></label>
   <div className="mc-actions">
    <button type="button" className="button danger" disabled={busy} onClick={()=>void decide('REJECTED')}>拒绝订单</button>
    {!waiting&&<><button className="button" disabled={busy} onClick={()=>void decide('NEEDS_INFO')}>退回补充资料</button>
     <button className="button primary" disabled={busy||!!problems.length||['LT650','UNVERIFIABLE'].includes(form.band)} onClick={()=>void decide('APPROVED')}>审核通过并发起签约</button></>}
   </div>
  </section>}
 </>;
}
