import {inputDate} from './scene-models.ts';

export const inventoryStatuses=['FREE','IN_USE','BOOKED','HELD','UNAVAILABLE','PROJECTED_FREE','UNKNOWN'] as const;
export type InventoryStatus=typeof inventoryStatuses[number];
type IntervalStatus=Exclude<InventoryStatus,'FREE'>;
export type InventoryInterval={startAt:string;endAt:string;status:IntervalStatus;scenarioId?:string};
const blindBoxStages=['BOOKED_OUTBOUND','BOOKED_RETURN','DESIGNATION_OUTBOUND','DESIGNATION_RETURN','RESERVATION_HELD','AWAITING_DRAW','DRAWN','CONFIRMED'] as const;
type BlindBoxHold={
 holdId:string;reservationId:string;allocationId:string|null;orderId:string|null;poolVersionId:string;
 cycle?:'INITIAL'|'ROTATION'|'RESUME'|'RECOVERY'|'DESIGNATION';
 stage:typeof blindBoxStages[number];startsAt:string;endsAt:string;expiresAt:string|null;expiryReviewRequired:boolean;globallyBlocksAdmission:true;
};
export type BlindBoxDayStage=BlindBoxHold['stage']|'LOCKED';
export type InventoryVehicle={vehicleId:string;plateNumber:string|null;title:string;modelDefinitionId:string|null;modelLabel?:string;intervals:InventoryInterval[];blindBoxHold?:BlindBoxHold};
export type PendingInventoryBooking={scenarioId:string;startAt:string;endAt:string;title:string;status:string;modelDefinitionIds:string[]};
export type LuxuryInventory={year:number;throughDate?:string;asOf:string;bookingEnabled?:boolean;vehicles:InventoryVehicle[];pendingBookings:PendingInventoryBooking[]};

const dayMilliseconds=86_400_000;
const codes=new Set(inventoryStatuses.filter(status=>status!=='FREE'));
const precedence:IntervalStatus[]=['IN_USE','BOOKED','HELD','UNAVAILABLE','UNKNOWN','PROJECTED_FREE'];
const pendingStatuses=new Set(['DRAFT','AWAITING_CONFIRMATION','AWAITING_SIGNATURE']);
const record=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const string=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0;
const nullableString=(value:unknown)=>value===null||string(value);
const instant=(value:unknown):value is string=>string(value)&&/T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));

function range(value:Record<string,unknown>){
 return instant(value.startAt)&&instant(value.endAt)&&Date.parse(value.startAt)<Date.parse(value.endAt);
}
function validBlindBoxHold(value:unknown){
 if(!record(value)||!string(value.holdId)||!string(value.reservationId)||!string(value.poolVersionId)||
   !instant(value.startsAt)||!instant(value.endsAt)||Date.parse(value.startsAt)>=Date.parse(value.endsAt)||
   (value.cycle!==undefined&&(!string(value.cycle)||!['INITIAL','ROTATION','RESUME','RECOVERY','DESIGNATION'].includes(value.cycle)))||
   !blindBoxStages.includes(value.stage as BlindBoxHold['stage'])||
   value.globallyBlocksAdmission!==true||typeof value.expiryReviewRequired!=='boolean')return false;
 if(value.stage==='DESIGNATION_OUTBOUND'||value.stage==='DESIGNATION_RETURN')return string(value.allocationId)&&
   string(value.orderId)&&instant(value.expiresAt)&&Date.parse(value.expiresAt)<=Date.parse(value.startsAt);
 if(value.stage==='RESERVATION_HELD')return value.allocationId===null&&nullableString(value.orderId)&&
   instant(value.expiresAt)&&Date.parse(value.expiresAt)<=Date.parse(value.startsAt);
 return string(value.allocationId)&&string(value.orderId)&&value.expiresAt===null&&value.expiryReviewRequired===false;
}

function validStart(day:string){
 const time=Date.parse(day+'T00:00:00Z');
 return /^\d{4}-\d{2}-\d{2}$/.test(day)&&day>='2000-01-01'&&day<='9998-12-31'&&Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===day;
}
export function inventoryDates(startDate:string,days:number){
 if(!validStart(startDate)||!Number.isInteger(days)||days<1||days>30)throw new Error('请核对起始日期和查看天数。');
 const start=Date.parse(startDate+'T00:00:00Z');
 return Array.from({length:days},(_,i)=>new Date(start+i*dayMilliseconds).toISOString().slice(0,10));
}
export function inventorySelection(params:URLSearchParams,today:ReturnType<typeof inventoryToday>){
 const [startDate='',extra]=params.getAll('startDate');
 if(extra!==undefined||!validStart(startDate))return {year:today.year,month:today.month,startDate:'',days:1};
 const values=params.getAll('days');
 const days=values.length===1&&/^(?:[1-9]|[12]\d|30)$/.test(values[0])?Number(values[0]):1;
 return {year:Number(startDate.slice(0,4)),month:Number(startDate.slice(5,7)),startDate,days};
}

export function parseLuxuryInventory(value:unknown,year:number,throughDate?:string):LuxuryInventory{
 const invalid=()=>{throw Error('豪车库存响应与当前查询不一致，请刷新后核对。');};
 if(!record(value)||value.year!==year||value.throughDate!==throughDate||!instant(value.asOf)||!Array.isArray(value.vehicles)||!Array.isArray(value.pendingBookings)||
  (value.bookingEnabled!==undefined&&typeof value.bookingEnabled!=='boolean'))return invalid();
 const cars=new Set<string>(),bookings=new Set<string>();
 for(const car of value.vehicles){
  if(!record(car)||!string(car.vehicleId)||cars.has(car.vehicleId)||!string(car.title)||!nullableString(car.plateNumber)||!nullableString(car.modelDefinitionId)||
   (car.modelLabel!==undefined&&!string(car.modelLabel))||(car.blindBoxHold!==undefined&&!validBlindBoxHold(car.blindBoxHold))||
   !Array.isArray(car.intervals)||!car.intervals.every(interval=>record(interval)&&range(interval)&&
    string(interval.status)&&codes.has(interval.status as IntervalStatus)&&(interval.scenarioId===undefined||string(interval.scenarioId))))return invalid();
  cars.add(car.vehicleId);
 }
 for(const booking of value.pendingBookings){
  if(!record(booking)||!string(booking.scenarioId)||bookings.has(booking.scenarioId)||!range(booking)||!string(booking.title)||
    !string(booking.status)||!pendingStatuses.has(booking.status)||!Array.isArray(booking.modelDefinitionIds)||!booking.modelDefinitionIds.every(string))return invalid();
  bookings.add(booking.scenarioId);
 }
 return value as LuxuryInventory;
}

export function inventoryMonth(year:number,month:number){
 const days=new Date(Date.UTC(year,month,0)).getUTCDate();
 const prefix=`${year}-${String(month).padStart(2,'0')}-`;
 return Array.from({length:days},(_,index)=>`${prefix}${String(index+1).padStart(2,'0')}`);
}

export function inventoryDayOverlaps(value:{startAt:string;endAt:string},day:string){
 const start=Date.parse(`${day}T00:00:00+08:00`);
 return Date.parse(value.startAt)<start+dayMilliseconds&&Date.parse(value.endAt)>start;
}

export function inventoryDay(vehicle:InventoryVehicle,day:string):{status:InventoryStatus;intervals:InventoryInterval[];holdStage?:BlindBoxDayStage}{
 const intervals=vehicle.intervals.filter(interval=>inventoryDayOverlaps(interval,day));
 const status=precedence.find(candidate=>intervals.some(interval=>interval.status===candidate))??'FREE';
 const hold=vehicle.blindBoxHold;
 if(hold&&status==='HELD'){
  const inWindow=inventoryDayOverlaps({startAt:hold.startsAt,endAt:hold.endsAt},day);
  return {status,intervals,holdStage:inWindow?hold.stage:'LOCKED'};
 }
 return {status,intervals};
}

export function inventoryToday(){
 const today=inputDate(new Date().toISOString()).slice(0,10);
 return {year:Number(today.slice(0,4)),month:Number(today.slice(5,7)),day:today};
}
