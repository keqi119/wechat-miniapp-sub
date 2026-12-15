import {useEffect,useRef,useState} from 'react';
import {api,can} from '../core';
import {LuxuryCommand} from '../luxury-command';
import './catalog-settings.css';

type Line='MAINCAR'|'DRAW';
export type CatalogSetting={
 line:Line;subjectId:string;versionId:string;revision:number;visible:boolean;recommended:boolean;sortOrder:number;
};
const path='/admin/luxury/catalog-settings';
export async function loadSettings(line:Line,signal?:AbortSignal){
 const {items}=await api.request<{items:CatalogSetting[]}>(path+'?line='+line,{permission:'luxury.read',signal,cache:'no-store'});
 const byId=new Map<string,CatalogSetting>();
 for(const row of items){
  if(row.line!==line||!row.subjectId||!row.versionId||!Number.isSafeInteger(row.revision)||row.revision<0||
   typeof row.recommended!=='boolean'||typeof row.visible!=='boolean'||!Number.isInteger(row.sortOrder)||
   row.sortOrder<0||row.sortOrder>9999||byId.has(row.subjectId))throw Error('请重新核对商品展示设置');
  byId.set(row.subjectId,row);
 }
 return byId;
}
export function displayOrder(a?:CatalogSetting,b?:CatalogSetting){
 return Number(!!b?.recommended)-Number(!!a?.recommended)||(a?.sortOrder??0)-(b?.sortOrder??0);
}
export function DisplaySettings({setting,title,reload}:{setting?:CatalogSetting;title:string;reload:()=>void}){
 const [open,setOpen]=useState(false);
 if(!setting)return null;
 const writable=['luxury.write','goods.write'].every(key=>can(api.session?.user.permissions??[],key));
 return <>
  {writable&&<button type="button" className="lc-edit" onClick={()=>setOpen(true)}>展示设置</button>}
  {open&&writable&&<SettingsEditor setting={setting} title={title} cancel={()=>setOpen(false)} reload={()=>{setOpen(false);reload();}}/>}
 </>;
}
function SettingsEditor({setting,title,cancel,reload}:{setting:CatalogSetting;title:string;cancel:()=>void;reload:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const [visible,show]=useState(setting.visible),[recommended,recommend]=useState(setting.recommended);
 const [rank,setRank]=useState(String(setting.sortOrder));
 const [command]=useState(()=>new LuxuryCommand());
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const node=ref.current!;
  node.showModal();
  return ()=>{node.close();command.dispose();};
 },[command]);
 const blocked=busy||command.hasPending||command.phase==='conflict';
 const valid=/^[0-9]{1,4}$/.test(rank),sortOrder=Number(rank);
 const changed=visible!==setting.visible||recommended!==setting.recommended||sortOrder!==setting.sortOrder;
 const action=visible!==setting.visible?(visible?'确认上架':'确认下架'):'保存设置';
 const label=command.phase==='conflict'?'刷新商品':command.phase==='unknown'?'重试同一操作':command.phase==='readback'?'重新核对结果':action;
 async function save(){
  if(busy)return;
  if(command.phase==='conflict'){reload();return;}
  if(!changed||!valid)return;
  setBusy(true);setError('');
  try{
   const {subjectId,versionId,line,revision}=setting;
   let verified=false;
   await command.execute(path,{subjectId,versionId,line,revision,visible,recommended,sortOrder},
    (url,options)=>api.request(url,options),async()=>{
     const stored=(await loadSettings(line)).get(subjectId);
     verified=stored?.versionId===versionId&&stored.revision===revision+1&&stored.visible===visible&&
      stored.recommended===recommended&&stored.sortOrder===sortOrder;
    });
   if(!verified){command.phase='conflict';throw Error('展示设置已变化，请刷新商品后核对');}
   reload();
  }catch(e){setError(e instanceof Error?e.message:'暂时无法保存，请核对展示结果');}
  finally{setBusy(false);}
 }
 return <dialog ref={ref} className="lc-dialog" aria-label="商品展示设置" onCancel={e=>{e.preventDefault();if(!busy)cancel();}}>
  <form onSubmit={e=>{e.preventDefault();void save();}}>
   <header><strong>商品展示设置</strong><span>{title}</span></header>
   <fieldset disabled={blocked}>
    <legend>小程序展示</legend>
    <div className="lc-choice">{[true,false].map(on=><label key={String(on)}>
     <input type="radio" name="listed" checked={visible===on} onChange={()=>show(on)}/>{on?'上架':'下架'}
    </label>)}</div>
    <p>{visible?'按当前发布版本展示。是否可申请仍由交易设置与可用车源决定。':'从小程序移除，停止接收该商品的新申请。已提交申请、已签合同和车辆档期保持原样。'}</p>
    <div className="lc-order">
     <label><input type="checkbox" checked={recommended} onChange={e=>recommend(e.target.checked)}/>优先推荐</label>
     <label>排序<input type="number" inputMode="numeric" min={0} max={9999} step={1} value={rank} onChange={e=>setRank(e.target.value)}/></label>
    </div>
    <p>{valid?'推荐商品优先。同组按 0 到 9999 升序排列。':'请输入 0 到 9999 的整数。'}</p>
   </fieldset>
   {error&&<p role="alert">{error}</p>}
   <footer>
    <button type="button" className="button" disabled={busy} onClick={cancel}>取消</button>
    <button type="submit" className={'button primary'+(setting.visible&&!visible?' lc-hide':'')} disabled={busy||!changed||!valid}>{busy?'正在核对…':label}</button>
   </footer>
  </form>
 </dialog>;
}
