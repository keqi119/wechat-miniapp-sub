import {useCallback,useMemo,useState} from 'react';
import {api,can} from '../core';
import {resourceHref} from '../modules/navigation';
import {coverageRange,vehicleStatus,validIssues,beijingSecond,type CoverageRange,type StockIssue,type VehicleStatus} from './stock-status';
import {supplyHref} from '../vehicle-supply-model';
import {GuidanceLink} from '../guidance-link';
import {Drawer} from '../ui';
import {InventoryRotationQueue,useRotationQueue} from './inventory-rotations';
import {InventoryIntent} from './inventory-intent';
import {inventoryDates,inventorySelection,inventoryDay,inventoryDayOverlaps,inventoryMonth,inventoryStatuses,inventoryToday,parseLuxuryInventory,type BlindBoxDayStage,type InventoryStatus,type InventoryVehicle,type PendingInventoryBooking} from './inventory-model';
import {mainCarRights} from './models';
import {InventorySceneBooking} from './scene-bookings';
import {inputDate,nameOf} from './scene-models';
import {Gate,ReadState,useRead} from './workspace';
import './inventory.css';

const statusNames:Record<InventoryStatus,string>={FREE:'空闲',IN_USE:'租用中',BOOKED:'已预约',HELD:'报价预留',UNAVAILABLE:'不可排期',PROJECTED_FREE:'预计空闲',UNKNOWN:'待核对'};
const statusMarks:Record<InventoryStatus,string>={FREE:'空',IN_USE:'租',BOOKED:'约',HELD:'留',UNAVAILABLE:'停',PROJECTED_FREE:'预',UNKNOWN:'待'};
const holdTitles={INITIAL:'首次配车',ROTATION:'正常轮换',RESUME:'暂停后恢复',RECOVERY:'指定换车 · 套餐返程',DESIGNATION:'指定换车'};
const blindBoxLabels:Record<BlindBoxDayStage,string>={BOOKED_OUTBOUND:'指定换出已预约',BOOKED_RETURN:'套餐返程已预约',DESIGNATION_OUTBOUND:'指定换出预留',DESIGNATION_RETURN:'套餐返程预留',RESERVATION_HELD:'抽卡签约前预留',AWAITING_DRAW:'待抽卡',DRAWN:'已抽卡待确认',CONFIRMED:'已确认待交接',LOCKED:'抽卡车辆锁定'};
const weekdays=['日','一','二','三','四','五','六'];
const timeLabel=(at:string)=>inputDate(at).slice(0,16).replace('T',' ');
const vehicleName=(vehicle:InventoryVehicle)=>[vehicle.plateNumber||'未登记车牌',vehicle.title].join(' · ');
const months=Array.from({length:12},(_,index)=>index+1);

type DrawerContent=
 | {kind:'day';vehicle:InventoryVehicle;day:string}
 | {kind:'booking';scenarioId:string;vehicleId?:string}
 | {kind:'intent';vehicle?:InventoryVehicle;day?:string};

export function LuxuryInventoryPage(){return <Gate><Inventory/></Gate>;}

function Inventory(){
 const [today]=useState(inventoryToday);
 const [params]=useState(()=>new URLSearchParams(window.location.hash.split('?')[1]));
 const [initial]=useState(()=>inventorySelection(params,today));
 const [vehicleId,setVehicleId]=useState(()=>params.get('vehicleId')||'');
 const [search,setSearch]=useState(''),[focusDay,setFocusDay]=useState(initial.startDate);
 const [dayCount,setDayCount]=useState(initial.days);
 const [year,setYear]=useState(initial.year),[month,setMonth]=useState(initial.month);
 const [model,setModel]=useState(()=>[...new Set(params.getAll('modelId').filter(Boolean))].join(','));
 const days=focusDay?inventoryDates(focusDay,dayCount):inventoryMonth(year,month);
 const last=days[days.length-1];
 const throughDate=last>year+'-12-31'?last:undefined;
 const caption=!focusDay?month+' 月':dayCount===1?focusDay:focusDay+' 至 '+last;
 const clearDates=()=>{setFocusDay('');setDayCount(1);setDrawer(undefined);};
 const [drawer,setDrawer]=useState<DrawerContent>();
 const [refreshVersion,refresh]=useState(0);
 const refreshInventory=useCallback(()=>refresh(value=>value+1),[]);
 const close=useCallback(()=>setDrawer(undefined),[]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const query=new URLSearchParams({year:String(year)});
  if(throughDate)query.set('throughDate',throughDate);
  const response=await api.request<unknown>('/admin/luxury/inventory?'+query,{permission:'luxury.read',signal});
  return parseLuxuryInventory(response,year,throughDate);
 },[year,throughDate,refreshVersion]);
 const read=useRead(load);
 const rotations=useRotationQueue(refreshVersion);
 const write=mainCarRights(api.session?.user).write;
 const bookingsClosed=read.value?.bookingEnabled===false;
 const canRecord=write&&read.value?.bookingEnabled===true;
 const models=useMemo(()=>{
  const options=new Map<string,string>();
  for(const vehicle of read.value?.vehicles||[]){
   if(vehicle.modelDefinitionId&&!options.has(vehicle.modelDefinitionId))options.set(vehicle.modelDefinitionId,vehicle.modelLabel??vehicle.title);
  }
  return [...options].sort((a,b)=>a[1].localeCompare(b[1],'zh-CN'));
 },[read.value]);
 const selectedModel=model;
 const selectedIds=useMemo(()=>new Set(selectedModel.split(',').filter(Boolean)),[selectedModel]);
 const fleet=useMemo(()=>{
  const term=search.trim().toLocaleLowerCase().replace(/\s/g,'');
  return read.value?.vehicles.filter(v=>(!vehicleId||vehicleId===v.vehicleId)&&(!selectedModel||selectedIds.has(v.modelDefinitionId??''))&&
   (!term||[v.title,v.plateNumber,v.modelLabel].some(text=>text?.toLocaleLowerCase().replace(/\s/g,'').includes(term))))??[];
 },[read.value,selectedModel,selectedIds,search,vehicleId]);
 const pending=read.value?.pendingBookings.filter(row=>!selectedModel||!row.modelDefinitionIds.length||row.modelDefinitionIds.some(id=>selectedIds.has(id)))??[];
 const summary=useMemo(()=>months.map(value=>{
  const result={month:value,free:0,projected:0};
  for(const day of inventoryMonth(year,value))for(const vehicle of fleet){
   const {status}=inventoryDay(vehicle,day);
   if(status==='FREE')result.free++;
   if(status==='PROJECTED_FREE')result.projected++;
  }
  return result;
 }),[year,fleet]);
 const annualCount=throughDate?pending.filter(row=>Date.parse(row.startAt)<Date.parse((year+1)+'-01-01T00:00:00+08:00')).length:pending.length;
 const activeBookings=pending.filter(row=>days.some(day=>inventoryDayOverlaps(row,day)));
 const openBooking=(scenarioId:string,vehicleId?:string)=>setDrawer({kind:'booking',scenarioId,vehicleId});
 const chooseYear=(value:number)=>{clearDates();setYear(value);setMonth(value===today.year?today.month:1);};

 return <section className="luxury-inventory" aria-label="豪车库存">
  <header className="luxury-inventory-toolbar">
   <div><h1>豪车库存</h1>{read.value&&<p>{fleet.length} 台实车 · {beijingSecond(read.value.asOf)} 更新</p>}{bookingsClosed&&<p role="status">新场景预约尚未开放</p>}</div>
   <div className="luxury-inventory-tools">
    <button className="button" aria-label="上一年" disabled={year<=2000} onClick={()=>chooseYear(year-1)}>‹</button>
    <strong role="status">{year} 年</strong>
    <button className="button" aria-label="下一年" disabled={year>=9998} onClick={()=>chooseYear(year+1)}>›</button>
    <button className="button" onClick={()=>{chooseYear(today.year);setMonth(today.month);}}>回到本月</button>
    <label>车型 <select value={selectedModel} onChange={event=>setModel(event.target.value)}><option value="">全部车型</option>{model&&!models.some(([id])=>id===model)&&<option value={model}>{selectedIds.size>1?'产品范围 · '+selectedIds.size+' 条年款':'指定车型未匹配'}</option>}{models.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label>车牌或车型<input type="search" maxLength={64} value={search} onChange={e=>setSearch(e.target.value)} placeholder="输入车牌或车型"/></label>
    <label>查看日期<input type="date" min="2000-01-01" max="9998-12-31" value={focusDay} onChange={e=>{
     if(!e.target.validity.valid)return;
     const day=e.target.value;
     if(!day)return clearDates();
     setFocusDay(day);setYear(Number(day.slice(0,4)));setMonth(Number(day.slice(5,7)));setDrawer(undefined);
    }}/></label>
    {focusDay&&<>
     <label>查看天数<select aria-label="查看天数" value={dayCount} onChange={e=>{setDayCount(Number(e.target.value));setDrawer(undefined);}}>
      {Array.from({length:30},(_,i)=><option key={i+1} value={i+1}>{i+1} 天</option>)}
     </select></label>
     <button className="button" onClick={clearDates}>查看整月</button>
    </>}
    {vehicleId?<button className="button" onClick={()=>{setVehicleId('');setModel('');setSearch('');}}>取消单车筛选</button>:null}
    <button className="button" onClick={refreshInventory}>刷新</button>
    <button className={'button'+(rotations.attention?' rotation-attention':'')} aria-expanded={rotations.expanded}
     onClick={rotations.toggle}>轮换待办 {rotations.count}{rotations.attention?' · '+rotations.attention+' 项需关注':''}</button>
    {canRecord&&<button className="button primary" onClick={()=>setDrawer({kind:'intent'})}>登记预约意向</button>}
   </div>
  </header>
  {rotations.expanded&&<InventoryRotationQueue queue={rotations} write={write} refreshKey={refreshVersion}/>}
  {!read.value?<ReadState {...read}/>:<>
   <section className="panel luxury-inventory-overview" aria-label="全年库存">
    {summary.map(value=><button key={value.month} type="button" aria-pressed={value.month===month} onClick={()=>{clearDates();setMonth(value.month);}}>
     <strong>{value.month} 月</strong><span>空闲 {value.free} 车日</span>{value.projected>0&&<small>预计 {value.projected} 车日</small>}
    </button>)}
   </section>
   <section className="panel luxury-inventory-month" aria-label="逐车月度排期">
    <header><h2>{caption} · 逐车排期</h2><ul className="luxury-inventory-legend">{inventoryStatuses.map(status=><li key={status}><span className="luxury-inventory-chip" data-status={status}>{statusMarks[status]}</span>{statusNames[status]}</li>)}</ul></header>
    <p>{focusDay&&dayCount>1?'连续 '+dayCount+' 天，按上海时间逐日展示。':''}空闲表示当前没有排期占用。点开日期可核对主驾首月保险和授权。预计空闲可登记意向，车辆实际释放后可锁车。</p>
    {fleet.length?<div className="luxury-inventory-table-scroll" tabIndex={0} aria-label="滚动查看全部日期和实车"><table>
     <thead><tr><th scope="col">车牌 / 车型</th>{days.map(day=><th scope="col" key={day} data-today={day===today.day} data-chosen={!!focusDay} aria-label={day}>
      {focusDay&&dayCount>1&&(day===focusDay||day.endsWith('-01'))?Number(day.slice(5,7))+'/':''}{Number(day.slice(-2))}<small>{weekdays[new Date(day+'T00:00:00Z').getUTCDay()]}</small>
     </th>)}</tr></thead>
     <tbody>{fleet.map(vehicle=><tr key={vehicle.vehicleId}>
      <th scope="row"><strong>{vehicle.plateNumber||'未登记车牌'}</strong><small>{vehicle.title}{vehicle.blindBoxHold?' · '+blindBoxLabels[vehicle.blindBoxHold.stage]:''}</small></th>
      {days.map(day=>{const {status,holdStage}=inventoryDay(vehicle,day);return <td key={day}>
       <button type="button" className="luxury-inventory-chip" data-status={status} aria-label={`${vehicleName(vehicle)} · ${day} · ${holdStage?blindBoxLabels[holdStage]:statusNames[status]}`} onClick={()=>setDrawer({kind:'day',vehicle,day})}>{statusMarks[status]}</button>
      </td>;})}
     </tr>)}</tbody>
    </table></div>:<p className="luxury-inventory-empty">当前筛选没有可查看的豪车档案。</p>}
   </section>
   <section className="panel luxury-inventory-queue" aria-label="客户预约待办">
    <header><h2>客户预约待办</h2><span>{!focusDay?'本月':dayCount===1?'当日':'所选时段'} {activeBookings.length} 笔 · 全年 {annualCount} 笔</span></header>{(vehicleId||search.trim())&&<p>待办按车型和日期汇总，含尚未分配实车的预约。</p>}
    <BookingRows rows={activeBookings} onOpen={openBooking}/>
   </section>
  </>}
  {drawer&&<Drawer key={drawer.kind} size={drawer.kind==='day'?'compact':'wide'} title={drawer.kind==='intent'?'登记预约意向':drawer.kind==='day'?'实车档期':'场景预约办理'} subtitle={drawer.kind==='day'?`${vehicleName(drawer.vehicle)} · ${drawer.day}`:undefined} onClose={close}>
   {drawer.kind==='booking'?<InventorySceneBooking key={drawer.scenarioId} id={drawer.scenarioId} vehicleId={drawer.vehicleId} onChanged={refreshInventory}/>:drawer.kind==='intent'?
    write&&!bookingsClosed?<InventoryIntent vehicleId={drawer.vehicle?.vehicleId} modelDefinitionId={drawer.vehicle?.modelDefinitionId??undefined} startDay={drawer.day} updated={refreshInventory}/>:<p>当前无法登记新意向，请核对平台预约状态。</p>:<DayDetails
    vehicle={read.value?.vehicles.find(item=>item.vehicleId===drawer.vehicle.vehicleId)??drawer.vehicle} day={drawer.day} pending={read.value?.pendingBookings??[]} onOpen={openBooking}
    onIntent={canRecord?()=>setDrawer({kind:'intent',vehicle:drawer.vehicle,day:drawer.day}):undefined}/>}
  </Drawer>}
 </section>;
}

function BookingRows({rows,onOpen}:{rows:PendingInventoryBooking[];onOpen:(id:string)=>void}){
 if(!rows.length)return <p className="luxury-inventory-empty">暂无待办预约。</p>;
 return <ul className="luxury-inventory-booking-list">{rows.map(row=><li key={row.scenarioId}>
  <strong>{row.title}</strong><time dateTime={row.startAt}>{timeLabel(row.startAt)} 至 {timeLabel(row.endAt)}</time>
  <span>{nameOf(row.status)}</span><button type="button" className="text-button" onClick={()=>onOpen(row.scenarioId)}>办理预约</button>
 </li>)}</ul>;
}

type CarMonth=VehicleStatus&CoverageRange&{vehicleId:string;startDate:string;blockers:StockIssue[]};
function FirstMonth({id,day}:{id:string;day:string}){
 const [time,edit]=useState(''),[deliveryTime,apply]=useState('');
 const picked=time.length===5?time+':00':time;
 const future=day>inventoryToday().day;
 const changed=picked!==deliveryTime;
 const read=useRead(useCallback(async(signal?:AbortSignal)=>{
  const path='/admin/luxury/inventory/vehicles/'+encodeURIComponent(id)+'/first-month?'+new URLSearchParams({startDate:day,...(deliveryTime?{deliveryTime}:{})});
  const result=await api.request<CarMonth>(path,{permission:'luxury.read',signal,cache:'no-store'});
  if(result.vehicleId!==id||result.startDate!==day||!validIssues(result.blockers)||
    !['FREE','OCCUPIED','MAINTENANCE'].includes(result.occupancy??'')||typeof result.currentValid!=='boolean'||
    !result.startsAt||beijingSecond(result.startsAt).slice(0,10)!==day||
   deliveryTime&&beijingSecond(result.startsAt)!==day+' '+deliveryTime||coverageRange(result).includes('未核实'))throw Error('未核实首月条件');
  return result;
 },[id,day,deliveryTime]));
 const car=read.value;
 return <section className="luxury-inventory-appointment" aria-label="主驾首月核验">
  <h3>主驾首月核验</h3>
  {future&&<>
   <div className="luxury-inventory-tools">
    <label>约定交付时间 <input type="time" step="1" value={time} onChange={e=>edit(e.target.value)}/></label>
    <button className="text-button" disabled={!picked||!changed} onClick={()=>apply(picked)}>按约定时间核对</button>
    {(time||deliveryTime)&&<button className="text-button" onClick={()=>{edit('');apply('');}}>按日期核对</button>}
   </div>
   <p>未指定时间时按北京时间零点预检。这里的选择不修改预约。</p>
  </>}
  {changed?<p>交付时间已变更，请重新核对。</p>:!car?<p>{read.error?'首月条件未核实，请重新核对。':'正在核对实车…'}</p>:<>
   <strong>{vehicleStatus(car)}</strong>
   <p>{coverageRange(car)}</p>
   {car.blockers.map((item,i)=><div key={item.code+i}>{item.message}</div>)}
   <p>仅核对实车。能否下单还取决于商品范围、定价与文书。</p>
  </>}
  <div className="luxury-inventory-day-actions">
   <button className="text-button" disabled={changed||!read.error&&!car} onClick={read.retry}>重新核对</button>
   <GuidanceLink href={resourceHref('vehicles',id,'insurance')}>核对保险与披露附件</GuidanceLink>
  </div>
 </section>;
}

function DayDetails({vehicle,day,pending,onOpen,onIntent}:{vehicle:InventoryVehicle;day:string;pending:PendingInventoryBooking[];onOpen:(id:string,vehicleId?:string)=>void;onIntent?:()=>void}){
 const {status,intervals,holdStage}=inventoryDay(vehicle,day);
 const hold=holdStage?vehicle.blindBoxHold:undefined;
 const otherIntervals=hold?intervals.filter(interval=>interval.status!=='HELD'||interval.scenarioId):intervals;
 const affected=pending.filter(row=>!!vehicle.modelDefinitionId&&row.modelDefinitionIds.includes(vehicle.modelDefinitionId)&&inventoryDayOverlaps(row,day));
 return <div className="luxury-inventory-day">
  <div className="luxury-inventory-day-actions"><strong data-status={status}>{holdStage?blindBoxLabels[holdStage]:statusNames[status]}</strong><GuidanceLink href={'#vehicles?record='+encodeURIComponent(vehicle.vehicleId)}>查看车辆档案</GuidanceLink>{api.session?.user.permissions.some(p=>p==='*'||p==='goods.read')&&api.session?.user.permissions.some(p=>p==='*'||p==='vehicles.read')?<GuidanceLink href={supplyHref(vehicle.vehicleId,'LUXURY_MAINCAR')}>管理共享车源</GuidanceLink>:null}
   {onIntent&&['FREE','PROJECTED_FREE'].includes(status)&&<button type="button" className="button primary" onClick={onIntent}>登记意向</button>}
  </div>
  {status==='PROJECTED_FREE'&&<p>预计可用时段随归还进度更新。实际释放后可发报价并锁车。</p>}
  {hold&&<section className="luxury-inventory-appointment">
   <h3>{hold.stage.startsWith('DESIGNATION_')?'指定换车预留档期':hold.cycle?holdTitles[hold.cycle]:'抽卡履约档期'}</h3>
   <dl>
    <div><dt>计划开始</dt><dd><time dateTime={hold.startsAt}>{timeLabel(hold.startsAt)}</time></dd></div>
    <div><dt>计划结束</dt><dd><time dateTime={hold.endsAt}>{timeLabel(hold.endsAt)}</time></dd></div>
   </dl>
   {hold.expiresAt&&<p>预留截止 <time dateTime={hold.expiresAt}>{timeLabel(hold.expiresAt)}</time>{hold.expiryReviewRequired?' · 待核对释放':''}</p>}
   {hold.cycle==='RECOVERY'&&<p>归还指定车后，核对收车凭据，再按配车单交付返程车辆。</p>}
   {hold.cycle==='RESUME'&&<p>确认暂停期满和本次交车时间，优先接续已付时长和当月里程。</p>}
   {hold.cycle==='ROTATION'&&<p>请核对原车归还记录和本次交车时间，正常轮换不收换车服务费。</p>}
   {holdStage==='LOCKED'&&<p>实车锁定期间，须等占用释放后再办理其他预约。</p>}
   {hold.orderId&&<GuidanceLink href={'#orders?'+new URLSearchParams({record:hold.orderId})}>查看关联订单</GuidanceLink>}
  </section>}
  {otherIntervals.length>0&&<ul className="luxury-inventory-booking-list">{otherIntervals.map((item,index)=><li key={index}>
   <strong>{statusNames[item.status]}</strong><time dateTime={item.startAt}>{timeLabel(item.startAt)} 至 {timeLabel(item.endAt)}</time>
   {item.scenarioId&&<button type="button" className="text-button" onClick={()=>onOpen(item.scenarioId!,vehicle.vehicleId)}>查看预约</button>}
  </li>)}</ul>}
  {day>=inventoryToday().day&&['vehicles.read','goods.read','products.read','luxury.read'].every(p=>can(api.session?.user.permissions??[],p))&&
   <FirstMonth key={vehicle.vehicleId+day} id={vehicle.vehicleId} day={day}/>}
  <h3>对应车型的待办预约</h3>
  <BookingRows rows={affected} onOpen={id=>onOpen(id,status==='FREE'?vehicle.vehicleId:undefined)}/>
 </div>;
}
