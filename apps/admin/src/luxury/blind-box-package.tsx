import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {api,money,moneyToCents} from '../core';
import {GuidanceLink} from '../guidance-link';
import {ErrorNotice} from '../ui';
import {workbenchRuleHref} from '../luxury-product-workbench-model';
import {blindBoxDocumentRoles,blindBoxDocuments,blindBoxPackagesPath,samePackageConfiguration,type PackageConfiguration,type PackageDetail,type PackageKey,type PackageWriteReadback} from './blind-box-model';
import {ReadState,useQueue,useRead,type Action} from './workspace';
import './blind-box-package.css';

const statusNames={DRAFT:'草稿',PUBLISHED:'已发布',RETIRED:'历史版本'};
const detailsPath=(path:string,version?:string)=>version?path+'?'+new URLSearchParams({versionId:version}):path;

export function BlindBoxPackagePanel({packageKey,refreshVersion,write,onLockedChange,onUpdated}:{packageKey:PackageKey;refreshVersion:number;write:boolean;onLockedChange:(locked:boolean)=>void;onUpdated:()=>void}){
 const [selectedId,setSelectedId]=useState('');
 const path=blindBoxPackagesPath+'/'+packageKey;
 const queue=useQueue(blindBoxPackagesPath,'',1,{intentScope:'package:'+packageKey});
 const load=useCallback((signal?:AbortSignal)=>api.request<PackageDetail>(detailsPath(path,selectedId),{permission:'luxury.read',signal}),[path,selectedId,queue.refreshVersion,refreshVersion]);
 const read=useRead(load),detail=read.value;
 useEffect(()=>{onLockedChange(queue.locked);return()=>onLockedChange(false);},[onLockedChange,queue.locked]);
 useEffect(()=>{if(queue.refreshVersion>0)onUpdated();},[onUpdated,queue.refreshVersion]);
 if(!detail)return <section className="luxury-workbench-card">{queue.notice}<ReadState {...read}/></section>;
 if(detail.key!==packageKey||selectedId&&detail.selectedVersion?.id!==selectedId)
  return <section className="luxury-workbench-card"><ErrorNotice error={Error('订阅包版本读取不一致。')} retry={read.retry}/></section>;
 const version=detail.selectedVersion,latest=detail.versions[0];
 const draft=version?.status==='DRAFT'&&version.id===latest?.id;
 const inUse=version?.status==='RETIRED'&&version.id===latest?.id
  ?detail.versions.find(item=>item.status==='PUBLISHED'||item.status==='DRAFT'):undefined;
 const canCreate=write&&!inUse&&(!version||version.id===latest?.id&&(version.status==='PUBLISHED'||version.status==='RETIRED'));
 const nextVersion=(latest?.version??0)+1;
 function run(label:string,route:string,body:Action['body'],expected:PackageWriteReadback){
  return queue.execute({label,path:route,body,readPath:detailsPath(path,expected.id),fixedRead:true,packageWrite:expected});
 }
 function createDraft(){
  setSelectedId('');
  void run('新建订阅包草稿',path+'/versions',{baseVersionId:latest?.id??null,revision:latest?.revision??0},{
   key:packageKey,version:nextVersion,revision:0,status:'DRAFT',
  });
 }
 return <section className="luxury-workbench-card" aria-label={detail.name+'订阅包配置'}>
  <header>
   <h2>{version?`${version.name} · 第 ${version.version} 版`:detail.name+' · 首发配置'}</h2>
   <div className="luxury-workbench-row-actions">
    {version?<label>订阅包版本 <select value={version.id} disabled={queue.locked} onChange={event=>setSelectedId(event.target.value)}>
     {detail.versions.map(item=><option key={item.id} value={item.id}>第 {item.version} 版 · {statusNames[item.status]}</option>)}
    </select></label>:null}
    {canCreate?<button className="button primary" disabled={queue.locked} onClick={createDraft}>{version?.status==='RETIRED'?'新建空白草稿':version?'追加新版草稿':'新建首版草稿'}</button>:null}
   </div>
  </header>
  {inUse?<div className="luxury-workbench-row-actions">
   <span>当前仍有在用版本，请先核对订阅包版本。</span>
   <button className="button" disabled={queue.locked} onClick={()=>setSelectedId(inUse.id)}>查看第 {inUse.version} 版 · {statusNames[inUse.status]}</button>
  </div>:null}
  {queue.notice}
  {version?<PackageForm key={version.id+':'+version.revision} detail={detail} initial={version.configuration} disabled={!draft||!write||queue.locked}
   drafting={draft&&write} onSave={configuration=>run('保存订阅包草稿',path+'/versions/'+encodeURIComponent(version.id)+'/edit',{revision:version.revision,configuration},
    {key:packageKey,id:version.id,version:version.version,revision:version.revision+1,status:'DRAFT',configuration})}
   onPublish={()=>run('发布订阅包',path+'/versions/'+encodeURIComponent(version.id)+'/publish',{revision:version.revision},
    {key:packageKey,id:version.id,version:version.version,revision:version.revision+1,status:'PUBLISHED',configuration:version.configuration})}/>:<p>建立草稿后确认月费、随机车池、付费指定范围和签署文书。</p>}
 </section>;
}

function PackageForm({detail,initial,disabled,drafting,onSave,onPublish}:{detail:PackageDetail;initial:PackageConfiguration;disabled:boolean;drafting:boolean;onSave:(config:PackageConfiguration)=>Promise<void>;onPublish:()=>Promise<void>}){
 const [configuration,setConfiguration]=useState(initial);
 const [monthly,setMonthly]=useState((initial.monthlyFen/100).toFixed(2));
 const [error,setError]=useState<unknown>();
 const [confirmPublish,setConfirmPublish]=useState(false);
 let monthlyFen:number|undefined;
 try{monthlyFen=moneyToCents(monthly);}catch{}
 const current={...configuration,monthlyFen:monthlyFen??0};
 const dirty=!samePackageConfiguration(current,initial);
 const canPublish=detail.publishChecks.canPublish&&!dirty&&!disabled;
 const blockers=detail.publishChecks.blockers;
 const scopes=new Map(detail.modelOptions.map(row=>[row.reference,row.options]));
 const assignments=new Map(configuration.poolMappings.map(row=>[row.reference,row.modelId]));
 const designated=new Map(detail.designatedOptions.map(row=>[row.modelId,row]));
 function save(event:FormEvent){
  event.preventDefault();
  if(disabled||!dirty)return;
  if(!monthlyFen||monthlyFen>Math.floor(2147483647/3)){setError(Error('请填写有效的月租金额，精确到分。'));return;}
  setError(undefined);void onSave({...current,name:current.name.trim()});
 }
 function changeMapping(reference:number,modelId:string){
  setConfiguration(prior=>({...prior,poolMappings:[
   ...prior.poolMappings.filter(row=>row.reference!==reference),...(modelId?[{reference,modelId}]:[]),
  ].sort((a,b)=>a.reference-b.reference)}));
 }
 return <form onSubmit={save}>
  <fieldset disabled={disabled} className="luxury-package-fields">
   <label>订阅包名称<input required maxLength={100} value={configuration.name} onChange={event=>setConfiguration({...configuration,name:event.target.value})}/></label>
   <label>月费（元）<input required inputMode="decimal" value={monthly} onChange={event=>setMonthly(event.target.value)}/></label>
   <label>每月里程（公里）<input required min={1} max={999999} type="number" value={configuration.kilometersPerMonth||''} onChange={event=>setConfiguration({...configuration,kilometersPerMonth:Number(event.target.value)})}/></label>
  </fieldset>
  <p>保证金 {monthlyFen?money(monthlyFen*2):'待核对'} · 最低 3 个月租金 {monthlyFen?money(monthlyFen*3):'待核对'}</p>
  <details className="luxury-workbench-guide">
   <summary>随机车池配置 · 已选 {assignments.size}／{detail.launch.models.length} 条</summary>
   <div className="luxury-publishing-table"><table aria-label="随机车池车型年款"><thead><tr><th scope="col">首发车型与年款</th><th scope="col">匹配系统车型档案</th><th scope="col">实车档案</th></tr></thead>
    <tbody>{detail.launch.models.map(model=>{
     const label=[model.brand,model.label,model.year,'款'].join(' ');
     const options=scopes.get(model.reference)??[],value=assignments.get(model.reference)??'';
     const coverage=detail.stockCoverage.find(row=>row.reference===model.reference&&row.modelId===value);
     return <tr key={model.reference}>
      <th scope="row">{label}{model.scarce?' · 稀缺':''}</th>
      <td><select aria-label={label} disabled={disabled||options.length===0&&!value} value={value} onChange={event=>changeMapping(model.reference,event.target.value)}>
       <option value="">{options.length?'请选择档案':'待补对应年款档案'}</option>
       {value&&!options.some(item=>item.modelId===value)?<option value={value}>原关联档案待核对</option>:null}
       {options.map(item=><option key={item.modelId} value={item.modelId}>{item.brand} {item.name} · {item.year} 款</option>)}
      </select> {value?<GuidanceLink href={'#model-definitions?'+new URLSearchParams({record:value})}>核对档案</GuidanceLink>:null}</td>
      <td>{coverage?`${coverage.registeredVehicleCount} 辆登记 · ${coverage.catalogVehicleCount} 辆展示`:'待匹配'}</td>
     </tr>;
    })}</tbody></table></div>
  </details>
  <details className="luxury-workbench-guide">
   <summary>付费指定范围 · {configuration.designatedModelIds.length} 个车型</summary>
   <fieldset disabled={disabled} className="luxury-package-fields">
    {[...new Set([...designated.keys(),...configuration.designatedModelIds])].map(id=>{
     const model=designated.get(id);
     return <label className="luxury-package-option" key={id}>
      <input type="checkbox" checked={configuration.designatedModelIds.includes(id)} onChange={event=>{
       const checked=event.target.checked;
       setConfiguration(prior=>({...prior,designatedModelIds:checked?[...prior.designatedModelIds,id]:prior.designatedModelIds.filter(value=>value!==id)}));
      }}/>{model?`${model.label} · ${model.year} 款`:'原指定车型待核对'}
     </label>;
    })}
    {!designated.size?<p>先在<GuidanceLink href="#luxury-product-warehouse">豪车产品仓库</GuidanceLink>核定可指定车型的定价。</p>:null}
   </fieldset>
  </details>
  <details className="luxury-workbench-guide">
   <summary>签署文书 · 已选 {Object.keys(configuration.documents).length}／{blindBoxDocumentRoles.length} 项</summary>
   <fieldset disabled={disabled} className="luxury-package-fields">
    {blindBoxDocumentRoles.map(role=>{
     const document=blindBoxDocuments[role],choices=detail.documentOptions[role]??[],value=configuration.documents[role]??'';
     return <label key={role}>{document.label}
      <select value={value} onChange={event=>{
       const id=event.target.value,documents={...configuration.documents};
       if(id)documents[role]=id;else delete documents[role];
       setConfiguration({...configuration,documents});
      }}>
       <option value="">请选择已启用版本</option>
       {value&&!choices.some(choice=>choice.id===value)?<option value={value}>原版本待核对</option>:null}
       {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.title} · 第 {choice.version} 版</option>)}
      </select><GuidanceLink href={workbenchRuleHref(document.type,value||undefined)}>核对文书</GuidanceLink>
     </label>;
    })}
   </fieldset>
  </details>
  {error?<ErrorNotice error={error}/>:null}
  {drafting&&<div className="luxury-workbench-row-actions">
   <button className="button primary" type="submit" disabled={disabled||!dirty}>保存草稿</button>
   <button className="button" type="button" disabled={!canPublish} onClick={()=>setConfirmPublish(true)}>发布订阅包</button>
   {blockers.length?<span className="luxury-workbench-badge is-pending">{blockers.length} 项待核对</span>:null}
  </div>}
  {drafting&&blockers.length>0&&<details className="luxury-workbench-guide" open>
   <summary>发布前待处理事项</summary>
   <ul className="luxury-package-blockers">{blockers.map((row,index)=><li key={row.code+':'+index}><span>{row.message}</span>{row.documentRole?<>{' '}<GuidanceLink href={workbenchRuleHref(blindBoxDocuments[row.documentRole].type)}>办理文书</GuidanceLink></>:null}</li>)}</ul>
  </details>}
  {canPublish&&confirmPublish&&<div className="luxury-workbench-attention">
   <p>确认启用本版价格、车池、指定范围及文书。已签订阅按签约版本履行。</p>
   <div className="luxury-workbench-row-actions"><button className="button" type="button" onClick={()=>setConfirmPublish(false)}>取消</button>
    <button className="button primary" type="button" onClick={()=>void onPublish()}>确认发布此版</button></div>
  </div>}
 </form>;
}
