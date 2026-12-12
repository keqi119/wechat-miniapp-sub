import {api,can} from './core';
import {BlindBoxCustodyPanel} from './luxury/blind-box-custody';
import {SegmentedOrder} from './luxury/segmented-order';
import {readOrderBusinessLocation} from './process-navigation';
import {CommandBoundary} from './domain-ui';
import {OrderEntitlements} from './entitlement-ui';
import {FulfillmentExceptionsPage} from './luxury/fulfillment-exceptions';
import {LuxurySchedulePage} from './luxury/schedule';
import {SceneBookingsPage} from './luxury/scene-bookings';
import {caseRoute,financeRoute,orderServicePanels,sceneRoute,type OrderServicePanel,type ScopedSceneProps} from './luxury/scene-models';
import {RenewalEntry} from './renewal-ui';
import {VehicleChangeEntry} from './swap-ui';
import {OrderUsageAccount} from './usage-ui';

const labels:Record<OrderServicePanel,string>={
 segments:'分段用车',monthly:'月度里程',schedule:'排期',bookings:'场景预约',exceptions:'履约异常',quarterly:'季度里程',
 renewal:'续期',swap:'换车',usage:'里程与加购',entitlements:'权益',
};

export function OrderBusinessServices({orderId,kind,segmented=false,managed,disabled,refreshKey,locationHash,openPanel,openSettlement,notify}:{
 orderId:string;kind:unknown;segmented?:boolean;managed:boolean;disabled:boolean;refreshKey:number;locationHash:string;
 openPanel:(panel:OrderServicePanel,child?:string)=>void;openSettlement:(caseId:string)=>void;notify:(text:string)=>void;
}){
 const user=api.session?.user,panels=orderServicePanels(kind,user,managed,segmented);
 const location=readOrderBusinessLocation(locationHash,orderId,panels);
 const selected=location?.panel||panels[0];
 if(kind==='LUXURY_BLIND_BOX'&&can(user?.permissions??[],'luxury.read'))
  return <BlindBoxCustodyPanel key={orderId} orderId={orderId} disabled={disabled} write={can(user?.permissions??[],'luxury.write')} refreshKey={refreshKey}/>;
 if(!selected)return <p className="muted">当前订单暂无可办理的用车事务。</p>;
 const setPanel=(panel:OrderServicePanel,child='')=>{if(panels.includes(panel))openPanel(panel,child);};
 const onOpenRecord:NonNullable<ScopedSceneProps['onOpenRecord']>=(view,id)=>{
  if(view===sceneRoute)setPanel('bookings',id);
  else if(view===caseRoute)setPanel('exceptions',id);
  else if(view==='luxury-schedule')setPanel('schedule');
  else if(view===financeRoute)openSettlement(id);
 };
 const scope={orderId,onOpenRecord,disabled};
 return <section className="order-business-services">
  <nav className="order-business-switch" aria-label="用车事务">
   {panels.map(key=><button key={key} type="button" className="button" aria-pressed={key===selected} onClick={()=>setPanel(key)}>{labels[key]}</button>)}
  </nav>
  <CommandBoundary disabled={disabled}>
   {selected==='segments'&&<SegmentedOrder orderId={orderId} refreshKey={refreshKey} disabled={disabled}/>}
   {selected==='monthly'&&<OrderUsageAccount orderId={orderId} refreshKey={refreshKey} disabled={disabled} monthly/>}
   {selected==='schedule'&&<LuxurySchedulePage {...scope}/>}
   {selected==='bookings'&&<SceneBookingsPage {...scope} selectedRecordId={location?.child}/>}
   {selected==='exceptions'&&<FulfillmentExceptionsPage {...scope} selectedRecordId={location?.child}/>}
   {selected==='quarterly'&&<OrderUsageAccount orderId={orderId} refreshKey={refreshKey} disabled={disabled} quarterly/>}
   {selected==='renewal'&&<RenewalEntry orderId={orderId} disabled={disabled}/>}
   {selected==='swap'&&<VehicleChangeEntry orderId={orderId} permissions={user?.permissions||[]} notify={notify}/>}
   {selected==='usage'&&<OrderUsageAccount orderId={orderId} refreshKey={refreshKey} disabled={disabled}/>}
   {selected==='entitlements'&&<OrderEntitlements orderId={orderId}/>}
  </CommandBoundary>
 </section>;
}
