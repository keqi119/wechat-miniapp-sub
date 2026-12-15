import {useEffect,useState} from 'react';
import {api,can} from './core';
import {LuxuryCommand} from './luxury-command';
import {useCommandDisabled} from './domain-ui';
import {ErrorNotice} from './ui';
import './vehicle-luxury-supply.css';

type Supply={vehicleId:string;vehicleRevision:number;revision:number;excluded:boolean;reason:string|null;changedAt:string|null};
type Props={vehicleId:string;vehicleRevision:number;refreshKey:number;disabled:boolean;freeze:(flag:boolean)=>void;reload:()=>void};

export function VehicleLuxurySupply({vehicleId,vehicleRevision,refreshKey,disabled,freeze,reload}:Props){
 const path='/admin/luxury/inventory/vehicles/'+encodeURIComponent(vehicleId)+'/supply';
 const session=api.session;
 const writable=['luxury.write','goods.write'].every(key=>can(session?.user.permissions??[],key));
 const [command]=useState(()=>new LuxuryCommand());
 const [state,setState]=useState<Supply>(),[editing,edit]=useState(false),[reason,setReason]=useState('');
 const [error,setError]=useState<unknown>(),[busy,setBusy]=useState(false);
 const blocked=useCommandDisabled()||disabled||busy;
 const locked=blocked||command.hasPending||command.phase==='conflict';
 const active=editing||command.hasPending||busy;
 async function read(signal?:AbortSignal){
  const v=await api.request<Supply>(path,{permission:'luxury.read',signal,cache:'no-store'});
  if(!v||v.vehicleId!==vehicleId||v.vehicleRevision!==vehicleRevision||
    !Number.isSafeInteger(v.revision)||v.revision<0||typeof v.excluded!=='boolean'||
    (v.revision===0?v.excluded||v.reason!==null||v.changedAt!==null:
      typeof v.reason!=='string'||!v.reason.trim()||typeof v.changedAt!=='string'||!Number.isFinite(Date.parse(v.changedAt))))
   throw Error('车辆或排除记录已变化，请刷新车辆后重新核对。');
  return v;
 }
 useEffect(()=>{
  const ctrl=new AbortController();
  setState(undefined);setError(undefined);
  read(ctrl.signal).then(value=>{
   if(!ctrl.signal.aborted&&api.session===session)setState(value);
  }).catch(e=>{if(!ctrl.signal.aborted&&api.session===session)setError(e);});
  return ()=>{ctrl.abort();command.dispose();};
 },[vehicleId,vehicleRevision,refreshKey,session,command]);
 useEffect(()=>{freeze(active);return ()=>freeze(false);},[active,freeze]);
 function close(){edit(false);setReason('');setError(undefined);}
 async function save(){
  if(!state||blocked||!writable||!reason.trim()||session!==api.session)return;
  if(command.phase==='conflict'){close();command.dispose();reload();return;}
  const request={vehicleRevision,revision:state.revision,excluded:!state.excluded,reason:reason.trim()};
  setBusy(true);setError(undefined);
  try{
   let confirmed:Supply|undefined;
   await command.execute(path,request,(url,options)=>api.request(url,options),async()=>{
    const saved=await read();
    if(saved.revision===state.revision+1&&saved.reason===request.reason&&saved.excluded===request.excluded)confirmed=saved;
   });
   if(!confirmed){command.phase='conflict';throw Error('排除记录有变化，请刷新车辆后核对。');}
   if(api.session===session){setState(confirmed);close();}
  }catch(e){if(api.session===session)setError(e);}
  finally{setBusy(false);}
 }
 const action=command.phase==='conflict'?'刷新车辆并核对':command.phase==='unknown'?'重试原操作':
  command.phase==='readback'?'重新核对结果':state?.excluded?'确认解除':'确认排除';
 return <section className="veh-lux-supply" aria-label="豪车履约范围">
  <div>
   <strong>豪车履约范围</strong>
   {state?<span className={state.excluded?'is-off':''}>{state.excluded?'已人工排除':'未人工排除'}</span>:null}
   <span>{state?.excluded?'暂停新的主驾、抽卡和场景分配。':'新分配仍须核验共享授权、车况、保险、合作与档期。'}</span>
   {state&&writable&&!editing?<button type="button" disabled={blocked} onClick={()=>edit(true)}>{state.excluded?'解除排除':'排除本车'}</button>:null}
  </div>
  {state?.reason?<p>{state.excluded?'排除原因':'上次解除原因'}　{state.reason}</p>:null}
  {state&&editing?<div>
   <span>{state.excluded?'解除后重新核验供车资格，不会自动上架。':'仅停止新的豪车分配，保留现有占用。'}电车展示和共享开关不变。</span>
   <input aria-label="调整原因" maxLength={300} value={reason} disabled={locked} placeholder="填写本次调整原因" onChange={e=>setReason(e.target.value)}/>
   <button type="button" disabled={locked} onClick={close}>取消</button>
   <button type="button" disabled={blocked||!reason.trim()} onClick={save}>{action}</button>
  </div>:null}
  {error?<ErrorNotice error={error} retry={!state&&!blocked?reload:undefined}/>:null}
  {!state&&!error?<small>读取排除记录中…</small>:null}
 </section>;
}
