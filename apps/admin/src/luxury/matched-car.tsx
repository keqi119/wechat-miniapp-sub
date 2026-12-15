import {useCallback,useState} from 'react';
import {api,can} from '../core';
import {ErrorNotice} from '../ui';
import {itemPath,requestsPath,type MainRequest} from './models';
import {useRead,type Execute} from './workspace';
import {GuidanceLink,resourceHref} from '../guidance-link';

type Choice={vehicleId:string;vehicleRevision:number;stockHash:string;needsPlan:boolean;year:number;title:string;plateNumber:string|null};
type Stock={requestId:string;revision:number;offerVersionId:string;requestedStartDate:string;items:Choice[]};
type Props={request:MainRequest;locked:boolean;execute:Execute};

export function MatchedCar({request,locked,execute}:Props){
 const path=itemPath(requestsPath,request.id);
 const [choice,choose]=useState(''),[refresh,loadAgain]=useState(0),[submitting,setSubmitting]=useState(false);
 const grants=api.session?.user.permissions??[];
 const permitted=can(grants,'vehicles.read')&&can(grants,'goods.read')&&can(grants,'goods.write');
 const load=useCallback(async(signal?:AbortSignal)=>{
  if(!permitted)return null;
  const data=await api.request<Stock>(path+'/eligible-stock',{permission:'luxury.read',signal,cache:'no-store'});
  if(!data||data.requestId!==request.id||data.revision!==request.revision||data.offerVersionId!==request.offerSnapshot.offerVersionId||
    data.requestedStartDate!==request.requestedStartDate||!Array.isArray(data.items)||
    new Set(data.items.map(car=>car?.vehicleId)).size!==data.items.length||
    data.items.some(car=>!car?.vehicleId||typeof car.needsPlan!=='boolean'||!/^[a-f0-9]{64}$/.test(car.stockHash)||
     !Number.isInteger(car.vehicleRevision)||car.vehicleRevision<0||!Number.isInteger(car.year)))return null;
  return data;
 },[permitted,path,request.id,request.revision,request.offerSnapshot.offerVersionId,request.requestedStartDate,refresh]);
 const {value:stock,error}=useRead(load);
 const selected=stock?.items.find(car=>car.stockHash===choice);
 const busy=locked||submitting;
 async function confirm(){
  if(busy||!selected)return;
  const {stockHash,vehicleId,vehicleRevision}=selected;
  setSubmitting(true);
  try{
   await execute({path:path+'/confirm-first-vehicle',readPath:path,fixedRead:true,
    body:{revision:request.revision,stockHash,vehicleId,vehicleRevision},label:'确认实际首车'});
  }finally{
   choose('');setSubmitting(false);
  }
 }
 if(!permitted)return <p>确认首车需具备车辆读取及履约方案管理权限。</p>;
 return <section aria-label="按车型确认首车">
  {error?<ErrorNotice error={error}/>:stock===null?<p role="alert">申请或商品版本已变化，请重新读取车源。</p>:
   !stock?<p role="status">正在核对车辆和档期…</p>:stock.items.length?<><label className="domain-field">实际首车
    <select disabled={busy} value={selected?.vehicleId??''} onChange={event=>choose(stock.items.find(c=>c.vehicleId===event.target.value)?.stockHash??'')}>
     <option value="">选择符合车型、年款和档期的实车</option>
     {stock.items.map(c=><option key={c.vehicleId} value={c.vehicleId}>{c.plateNumber||'暂无车牌'} · {c.title} · {c.year} 款</option>)}
    </select>
   </label>
   {selected&&<p>{selected.needsPlan?'确认后按本申请的定价建立履约方案并锁定实车。':'确认后沿用本车已有履约方案并锁定实车。'}
    <GuidanceLink href={resourceHref('vehicles',selected.vehicleId,'schedule')}>查看本车档期</GuidanceLink></p>}</>:
   <p>当前没有符合本次申请条件的车辆。请核对<GuidanceLink href="#luxury-inventory">豪车库存</GuidanceLink>。</p>}
  <div className="form-footer">
   <button type="button" className="button" disabled={busy||stock===undefined&&!error} onClick={()=>{choose('');loadAgain(v=>v+1);}}>重新核对车源</button>
   <button type="button" className="button primary" disabled={busy||!selected} onClick={confirm}>确认首车并转入申请</button>
  </div>
 </section>;
}
