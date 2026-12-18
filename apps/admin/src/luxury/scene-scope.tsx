import {useCallback,useEffect,useRef,useState} from 'react';
import {api,can} from '../core';
import type {PricingVersion,ProductProgress,ProductTab} from '../luxury-product-publishing';
import {itemPath,modelLabel,offersPath,type Model,type Offer} from './models';
import {SceneStock} from './model-stock';
import {ReleaseReview} from './maincar-release';
import {sameScope,scopeWrite,type ScopeResult} from './scene-scope-model';
import {directory,ReadState,useRead,type Execute} from './workspace';
import './scene-scope.css';

type Props={
 source:PricingVersion;product:ProductProgress;base:Offer;live?:Offer;
 canEdit:boolean;canRelease:boolean;locked:boolean;busy:boolean;result?:ScopeResult;
 editing:boolean;setEditing:(value:boolean)=>void;choose:(id:string,tab:ProductTab)=>void;
 execute:Execute;refreshVersion:number;dirty:boolean;
};
const validModel=(m:Model)=>!!m?.id&&!!m.brand?.trim()&&!!m.name?.trim()&&
 Number.isInteger(m.modelYear)&&m.modelYear!>=1900&&m.modelYear!<=2100;
const difference=(left:string[],right:string[])=>left.filter(id=>!right.includes(id));

export function SceneScopePanel({source,product,base,live,canEdit,canRelease,locked,busy,result,
 editing,setEditing,choose,execute,refreshVersion,dirty}:Props){
 const user=api.session?.user;
 const read=['products','vehicles','goods','model-definitions','luxury'].every(k=>can(user?.permissions??[],k+'.read'));
 const draft=base.status==='DRAFT',current=base.policyDraft.sceneModelDefinitionIds;
 const other=source.id!==base.productVersionId?product.versions.find(v=>v.id===base.productVersionId):undefined;
 const blocker=product.drafts.length>1?'存在多个商品草稿，请先核对商品版本。':
  source.id!==base.productVersionId?'请进入商品绑定的定价版本编辑。':
  dirty?'请先保存定价修改。':!can(user?.permissions??[],'luxury.write')?'当前账号无权编辑换用范围。':!canEdit?'当前定价未启用，请先核对商品和三档定价。':
  !read?'当前账号缺少车型或库存读取权限。':'';
 const [selection,change]=useState<string[]>([]),[only,mainOnly]=useState(false);
 const [review,showReview]=useState(false);
 const saving=result?.id===base.id;
 const feedback=result?.feedback?.baseId===base.id?result.feedback.message:undefined;
 const ask=saving&&result?.review&&draft;
 const needsModels=read&&(editing||review||ask);
 const load=useCallback(async(signal?:AbortSignal)=>needsModels?(await directory<Model>('/admin/model-definitions','model-definitions.read',signal)).filter(validModel):[],[needsModels]);
 const models=useRead(load);
 const labels=new Map((models.value||[]).map(m=>[m.id,modelLabel(m)]));
 const name=(id:string)=>labels.get(id)||'车型档案待核对';
 const ids=only?[]:selection;
 const added=difference(ids,current??[]),removed=difference(current??[],ids);
 const missing=!!models.value&&ids.some(id=>!labels.has(id));
 const valid=only||!!ids.length&&ids.length<=100&&!missing;
 const changed=!sameScope(current,ids);
 const ready=!!models.value&&!busy&&!blocker&&valid&&changed;
 const section=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(!saving)return;
  section.current?.scrollIntoView({block:'nearest'});
 },[saving]);
 useEffect(()=>{
  if(!ask||locked||!read||blocker||!canRelease)return;
  showReview(true);result?.dismiss();
 },[ask,locked,blocker,read,canRelease,result]);
 useEffect(()=>{
  if(!editing||!changed)return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
  const leave=(event:MouseEvent)=>{
   const link=(event.target as Element)?.closest<HTMLAnchorElement>('a[href]');
   if(link&&link.target!=='_blank'&&!event.defaultPrevented&&!event.ctrlKey&&!event.metaKey&&link.hash&&link.hash!==location.hash&&
      !window.confirm('换用范围有未保存的修改，确认离开？')){event.preventDefault();event.stopPropagation();}
  };
  window.addEventListener('beforeunload',warn);document.addEventListener('click',leave,true);
  return ()=>{window.removeEventListener('beforeunload',warn);document.removeEventListener('click',leave,true);};
 },[editing,changed]);
 function start(){
  if(locked||blocker)return;
  change(current??[]);mainOnly(current?.length===0);setEditing(true);
 }
 function save(confirm:boolean){
  if(!ready||confirm&&!canRelease)return;
  void execute({path:itemPath(offersPath,base.id)+'/scene-scope-drafts',readPath:offersPath,label:'保存换用范围',
   scopeWrite:scopeWrite(base,ids,'draft',confirm),
   body:{revision:base.revision,productVersionId:base.productVersionId,mode:only?'MAINCAR_ONLY':'SELECTED',sceneModelDefinitionIds:ids}});
 }
 const all=[...new Set([...(current??[]),...labels.keys()])];
 const before=live?.policyDraft.sceneModelDefinitionIds??[],after=current??[];
 const scopeLabel=(count:number)=>'已选 '+count+' 个车型';
 const caption=editing?(only?'仅主驾':scopeLabel(selection.length)):current===undefined?'换用范围待确认':current.length?scopeLabel(current.length):'仅主驾';
 const currentTitle=draft?'商品草稿':base.catalogState==='HIDDEN'?'已下架商品':'线上商品';
 return <section ref={section} className="scope-desk" aria-label="换用范围与库存">
  <header>
   <div><b>{currentTitle}第 {base.version} 版</b><span className="scope-count" aria-live="polite">{caption}</span>
    {draft&&live&&<span>线上商品第 {live.version} 版{live.catalogState==='HIDDEN'?' · 已下架':''}</span>}</div>
   {!editing&&<div>
    {other?<button type="button" className="button" disabled={locked} onClick={()=>choose(other.id,'supply')}>查看对应定价第 {other.version} 版</button>:
     <button type="button" className="button primary" disabled={locked||!!blocker} onClick={start}>编辑换用范围</button>}
    {draft&&canRelease&&!blocker&&current!==undefined&&<button type="button" className="button" disabled={locked} onClick={()=>showReview(true)}>核对并发布草稿</button>}
   </div>}
  </header>
  {blocker&&<p className="scope-warning">{blocker}</p>}
  {feedback&&<p className="scope-warning" role="alert">{feedback}</p>}
  {!editing&&saving&&!feedback&&<p role="status">{draft?'换用范围已保存为草稿，线上商品未变。':'已发布并核对换用范围。'}</p>}
  {editing&&<>
   <p>{draft?'将沿用最新草稿的其他改动。':'保存时会追加商品草稿。'}定价、履约实车、车况和文书保持不变，确认发布后才更新商品。</p>
   <div className="scope-kind" role="group" aria-label="换用方式">
    <label><input type="radio" name="scopeMode" checked={!only} disabled={busy} onChange={()=>mainOnly(false)}/>指定换用车型</label>
    <label><input type="radio" name="scopeMode" checked={only} disabled={busy} onChange={()=>mainOnly(true)}/>仅主驾</label>
    {!canRelease&&<span>当前账号可保存草稿，发布需相应权限。</span>}
   </div>
   {!only&&!selection.length&&<p className="scope-warning">至少勾选一个车型年款，或明确选择「仅主驾」。</p>}
   {!only&&selection.length>=100&&<p className="scope-warning">最多可选 100 个车型年款。</p>}
   {missing&&<p className="scope-warning">有已选车型缺少年款档案，请核对后再保存。</p>}
  </>}
  {needsModels&&!models.value&&<ReadState {...models}/>}
  {editing&&only?<p>仅提供主驾车辆，不提供场景换用。</p>:
   !editing&&!current?.length?<p>{current?'本版不提供场景换用。':'沿用原商品约定，编辑时请明确选择换用方式。'}</p>:
   <SceneStock modelIds={editing?all:after} refreshVersion={refreshVersion}
    edit={editing?{labels,selected:selection,disabled:busy||!models.value,toggle:(id,on)=>change(prev=>on?[...prev,id]:prev.filter(i=>i!==id))}:undefined}/>}
  {editing&&<>
   <div className="scope-delta" aria-live="polite">
    {!!added.length&&<p>新增　{added.map(name).join('、')}</p>}
    {!!removed.length&&<p>移除　{removed.map(name).join('、')}</p>}
   </div>
   <footer>
    <span>{caption}</span>
    <button type="button" className="button" disabled={busy} onClick={()=>setEditing(false)}>取消</button>
    <button type="button" className="button" disabled={!ready} onClick={()=>save(false)}>保存草稿</button>
    {canRelease&&<button type="button" className="button primary" disabled={!ready} onClick={()=>save(true)}>保存并发布</button>}
   </footer>
  </>}
  {review&&draft&&current!==undefined&&models.value&&canRelease&&!blocker&&
   <ReleaseReview source={source} draft={base} models={models.value} offers={[base]} locked={locked} close={()=>showReview(false)} execute={execute}
    scope={{currentId:live?.id??null,currentVersion:live?.version,added:difference(after,before).map(name),removed:difference(before,after).map(name)}}/>}
 </section>;
}
