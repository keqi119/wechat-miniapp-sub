import {useState} from 'react';
import {money} from '../core';
import type {PackageDetail} from './blind-box-model';
import './workbench-detail.css';
import './package-versions.css';

type Version=PackageDetail['versions'][number];
type Decision={id:string;revision:number;status:string;head:string};

export function PackageVersions({detail,locked,write,toggle,select}:{
 detail:PackageDetail;locked:boolean;write:boolean;
 toggle:(row:Version,head:string,reason:string)=>void;
 select:(id:string)=>void;
}){
 const [choice,ask]=useState<Decision>(),[reason,explain]=useState(''),[expanded,expand]=useState(false);
 const {versions,selectedVersion,salesVersionId}=detail;
 const head=versions.find(v=>v.id===salesVersionId);
 const target=choice&&choice.head===head?.id?versions.find(v=>v.id===choice.id&&v.revision===choice.revision&&v.status===choice.status):undefined;
 const pause=target?.status==='PUBLISHED',operation=pause?'停用':'恢复';
 const allowed=(v:Version)=>write&&head&&['PUBLISHED','SUSPENDED'].includes(v.status)&&
  Number.isSafeInteger(v.revision)&&v.revision>=0&&typeof v.snapshotHash==='string'&&/^[a-f0-9]{64}$/.test(v.snapshotHash);
 const rows=versions.filter((v,i)=>expanded||i<5||v.id===head?.id||v.id===selectedVersion?.id||v.id===target?.id);
 const label=(v:Version)=>'第 '+v.version+' 版';
 function change(){
  if(!head||!target||!allowed(target)||locked||!reason.trim())return;
  ask(undefined);toggle(target,head.id,reason.trim());
 }
 return <section className="lc-versions draw-versions">
  <div className="lc-row"><h3>套餐版本</h3><span>新版发布后，旧版保留原启用状态。已签合同按原版本履行。</span></div>
  <div className="draw-versions-scroll"><table aria-label="套餐版本记录">
   <thead><tr><th>版本</th><th>月费</th><th>月里程</th><th>状态</th><th>商品引用</th><th>操作</th></tr></thead>
   <tbody>{rows.map(v=>{
    const action=v.status==='PUBLISHED'?'停用':'恢复',current=v.id===head?.id;
    return <tr key={v.id} className={v.id===selectedVersion?.id?'selected':undefined}>
     <th scope="row"><button type="button" className="text-button" disabled={locked||v.id===selectedVersion?.id}
      onClick={()=>select(v.id)}>{label(v)}</button></th>
     <td>{Number.isSafeInteger(v.monthlyFen)?money(v.monthlyFen):'待核对'}</td>
     <td>{Number.isSafeInteger(v.kilometersPerMonth)?v.kilometersPerMonth!.toLocaleString('zh-CN')+' 公里':'待核对'}</td>
     <td>{({PUBLISHED:'已启用',SUSPENDED:'已停用',RETIRED:'已归档',DRAFT:'草稿'})[v.status]??'待核对'}</td>
     <td>{current?'当前商品引用':v.status==='DRAFT'?'未发布':head?'未引用':'—'}</td>
     <td>{allowed(v)?<button type="button" className="text-button" aria-label={action+label(v)}
      disabled={locked} onClick={()=>{ask({id:v.id,status:v.status,revision:v.revision,head:head!.id});explain('');}}>{action}</button>:'—'}</td>
    </tr>;
   })}</tbody>
  </table></div>
  {versions.length>5&&<button type="button" className="text-button" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded?'收起历史版本':'全部 '+versions.length+' 个版本'}</button>}
  {target&&<div className="lc-confirm" role="group" aria-label={operation+label(target)}>
   <strong>{operation}{target.name} · {label(target)}</strong>
   <p>{target.id===head?.id?pause?'停用后客户将无法浏览或申请本套餐，不会自动回退到旧版。':
    '恢复后按原有上架和交易设置展示及受理，不会自动上架已下架的商品。':
    pause?'停止本版后，关联的未签申请可能无法继续办理。当前商品引用不变。':'恢复本版后可继续核对原申请，当前商品引用不变。'}已签合同不受影响。</p>
   <div className="draw-version-confirm">
    <label>{operation}原因<input autoFocus maxLength={300} value={reason} disabled={locked}
     onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} onChange={e=>explain(e.target.value)}/></label>
    <button className="button" type="button" disabled={locked} onClick={()=>ask(undefined)}>取消</button>
    <button className="button primary" type="button" disabled={locked||!reason.trim()} onClick={change}>确认{operation}</button>
   </div>
  </div>}
 </section>;
}
