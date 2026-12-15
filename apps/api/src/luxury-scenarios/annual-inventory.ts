import {z} from 'zod';
import {shanghaiDay} from '../usage/rules';

const input=z.object({year:z.union([z.number(),z.string().regex(/^\d{4}$/).transform(Number)]).pipe(z.number().int().min(2000).max(9998))}).strict();
export const businessMidnight=(day:string)=>new Date(day+'T00:00:00+08:00');
export const serviceMidnight=(date:Date)=>businessMidnight(date.toISOString().slice(0,10));

export function annualInventoryRange(raw:unknown){
 const {year}=input.parse(raw);
 return {year,start:businessMidnight(year+'-01-01'),end:businessMidnight((year+1)+'-01-01')};
}
// A December lookup can include up to 29 days of January. Fetch them in
// the same read transaction so an omitted January interval cannot look free.
// Other users of annualInventoryRange (vehicle schedules) stay year-only.
const stockInput=input.extend({throughDate:z.string().regex(/^\d{4}-01-(?:0[1-9]|1\d|2\d)$/).optional()})
 .refine(({year,throughDate})=>!throughDate||throughDate.startsWith((year+1)+'-'),{path:['throughDate']});
export function inventoryCalendarRange(raw:unknown){
 const {year,throughDate}=stockInput.parse(raw);
 const range=annualInventoryRange({year});
 if(throughDate)range.end=new Date(+businessMidnight(throughDate)+86_400_000);
 return {range,throughDate};
}
export type AnnualInventoryRange=ReturnType<typeof annualInventoryRange>;
export type InventoryWindow={start:Date;end:Date};
export type InventoryStatus='IN_USE'|'BOOKED'|'HELD'|'UNAVAILABLE'|'PROJECTED_FREE'|'UNKNOWN';
export type InventoryFact=InventoryWindow&{status:InventoryStatus;scenarioId?:string};
export type InventoryAsset={vehicleId:string;plateNumber:string|null;title:string;modelDefinitionId:string|null;createdAt:Date;modelLabel?:string};
export type AssetCustody={since:Date;status:'IN_USE'|'HELD';expectedRelease?:Date|null;scenarioId?:string};

function unavailableWindows(range:InventoryWindow,coverage:InventoryWindow[]):InventoryFact[]{
 const blocked:InventoryFact[]=[];
 let cursor=+range.start;
 for(const window of [...coverage].sort((a,b)=>+a.start-+b.start)){
  if(+window.end<=cursor||+window.start>=+range.end)continue;
  if(+window.start>cursor)blocked.push({start:new Date(cursor),end:window.start,status:'UNAVAILABLE'});
  cursor=Math.max(cursor,+window.end);
 }
 if(cursor<+range.end)blocked.push({start:new Date(cursor),end:range.end,status:'UNAVAILABLE'});
 return blocked;
}

export function projectAnnualVehicle(range:AnnualInventoryRange,now:Date,asset:InventoryAsset,coverage:InventoryWindow[],facts:InventoryFact[],custody?:AssetCustody){
 const {createdAt,...row}=asset;
 const blockers=unavailableWindows({start:new Date(Math.max(+range.start,+now)),end:range.end},coverage);
 blockers.push({start:range.start,end:createdAt,status:'UNAVAILABLE'});
 // Present-day eligibility cannot establish whether an idle period in the past was rentable.
 blockers.push({start:createdAt,end:businessMidnight(shanghaiDay(now)),status:'UNKNOWN'});
 if(custody){
  const {since,status,scenarioId,expectedRelease}=custody;
  const expected=status==='IN_USE'&&expectedRelease&&+expectedRelease>Math.max(+now,+since)?expectedRelease:null;
  blockers.push({start:since,end:expected??range.end,status,scenarioId});
  if(expected)blockers.push({start:expected,end:range.end,status:'PROJECTED_FREE'});
 }
 const intervals=[...facts,...blockers].flatMap(({start,end,status,scenarioId})=>{
  const from=Math.max(+range.start,+start),until=Math.min(+range.end,+end);
  return from<until?[{startAt:new Date(from).toISOString(),endAt:new Date(until).toISOString(),status,...(scenarioId?{scenarioId}:{})}]:[];
 }).sort((a,b)=>a.startAt.localeCompare(b.startAt)||a.endAt.localeCompare(b.endAt)||a.status.localeCompare(b.status));
 return {...row,intervals};
}
