import {useEffect,useState} from 'react';
import {api,ApiError,can} from './core';
import {CommandBoundary} from './domain-ui';
import {ProcessReturn} from './process-navigation-ui';
import {GuidanceLink,resourceHref} from './guidance-link';
import {goodsAccess} from './goods-model';
import {VehicleLuxurySupply} from './vehicle-luxury-supply';
import {VehicleProductSlots} from './vehicle-product-slots';
import {checkSupplyVehicle,type supplyTarget} from './vehicle-supply-model';
import {ErrorNotice,Loading} from './ui';
import './vehicle-supply.css';

type Destination=NonNullable<ReturnType<typeof supplyTarget>>;
export function VehicleSupplyDesk({target}:{target:Destination}){
 const user=api.session?.user;
 if(target==='invalid')return <p role="alert">管理入口无效，请从商品列表或豪车库存重新选择车辆。</p>;
 if(!user||!can(user.permissions,'vehicles.read')||!goodsAccess(user.role,user.permissions).read||
   target.line==='LUXURY_MAINCAR'&&!can(user.permissions,'luxury.read'))return <p role="alert">当前账号无权管理此车，请核对车辆与商品读取权限。</p>;
 return <VehicleSupplyBody key={JSON.stringify([user.id,user.role,user.permissions,target])} target={target}/>;
}
function VehicleSupplyBody({target:{vehicleId,line,versionId}}:{target:Exclude<Destination,'invalid'>}){
 const [car,setCar]=useState<ReturnType<typeof checkSupplyVehicle>>(),[error,setError]=useState<unknown>();
 const [tick,setTick]=useState(0),[pending,setPending]=useState(true),[frozen,setFrozen]=useState(false);
 const [adjusting,setAdjusting]=useState(false);
 const luxury=line==='LUXURY_MAINCAR';
 const refresh=()=>{setPending(true);setTick(n=>n+1);};
 useEffect(()=>{
  const controller=new AbortController(),session=api.session;
  setError(undefined);
  api.request<unknown>('/admin/vehicles/'+encodeURIComponent(vehicleId),{signal:controller.signal,permission:'vehicles.read'})
   .then(data=>{
    if(controller.signal.aborted||session!==api.session)return;
    try{setCar(checkSupplyVehicle(data,vehicleId,line));}catch(err){setCar(undefined);throw err;}
   }).catch(err=>{
    if(controller.signal.aborted||session!==api.session)return;
    if(err instanceof ApiError&&[401,403,404].includes(err.status))setCar(undefined);
    setError(err);
   }).finally(()=>{if(!controller.signal.aborted&&session===api.session)setPending(false);});
  return ()=>controller.abort();
 },[vehicleId,line,tick,api.session]);
 return <section className="vehicle-supply-desk">
  <header><h1>{luxury?'共享车源管理':'按车管理'}</h1>
   {car?<strong>{car.title} · {car.plateNumber||'未登记车牌'}</strong>:null}
   <div>{frozen||adjusting?<span role="status">请先核对当前操作结果</span>:<>
    {api.session?<ProcessReturn userId={api.session.user.id}/>:null}
    <GuidanceLink href={luxury?'#luxury-inventory':'#goods'}>{luxury?'返回豪车库存':'返回商品列表'}</GuidanceLink>
    <GuidanceLink href={resourceHref('vehicles',vehicleId,'overview')}>车辆档案</GuidanceLink>
    <button className="button" onClick={refresh} disabled={pending}>刷新车辆</button>
   </>}</div>
  </header>
  {pending&&!car?<Loading label="读取车辆资料"/>:null}
  {error?<ErrorNotice error={error} retry={refresh}/>:null}
  {car&&luxury?<VehicleLuxurySupply vehicleId={vehicleId} vehicleRevision={car.revision} refreshKey={tick}
   disabled={pending||!!error||frozen} freeze={setAdjusting} reload={refresh}/>:null}
  {car?<CommandBoundary disabled={pending||!!error||adjusting}>
   <VehicleProductSlots vehicleId={vehicleId} vehicleStatus={car.status} vehicleRevision={car.revision}
    fixedLine={line} targetVersionId={versionId} refreshKey={car.revision} layout="workspace"
    onFrozenChange={setFrozen} onVehicleUpdated={refresh}/>
  </CommandBoundary>:null}
 </section>;
}
