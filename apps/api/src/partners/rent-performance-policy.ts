import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {fixedRentMonthBounds} from './fixed-rent-window';
import type {historicalLuxuryWindow} from './simple-agreements';
import type {RentAssignment} from './subscription-rent-allocation';

const id=z.string().trim().min(1).max(128);
export const reviewRequest=z.object({agreementVersionId:id,vehicleId:id,month:z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)}).strict();
export type SignedWindow=NonNullable<Awaited<ReturnType<typeof historicalLuxuryWindow>>>;
export type DriveSource='MAIN'|'SCENE'|'RESTORE'|'DRAW'|'DESIGNATED';
export type Supply={
 source:DriveSource;assignmentId:string;segmentId:string;vehicleId:string;vin:string;ownerId:string;
 agreementVersionId:string;contentHash:string;archiveIds:string[];
 term?:{schema:string;mode:string;number:string;version:string;vin:string;termHash:string;
  archiveVersionId:string;signedSha256:string;startsAt:string;endsAt:string};
 rate?:number|null;
};
type Drive={id:string;orderId:string;vehicleId:string;customerId:string;status:string;startAt:Date;
 endAt:Date|null;deliveryHandoverId:string|null;returnHandoverId:string|null;startReadingKm:number;endReadingKm:number|null};
type Handover={id:string;orderId:string;customerId:string;assignmentId:string|null;vehicleId:string|null;status:string;
 type:string;actualAt:Date|null;completedAt:Date|null;manifestHash:string;readingKm:number};
type Facts={order:{id:string;customerId:string};assignment:Drive;delivery:Handover;returned:Handover;
 receipt:{receiptId:string;receiptHash:string;correctedSwap?:boolean};supply:Supply;proof:SignedWindow;now:number};
const digest=(s:string)=>/^[0-9a-f]{64}$/.test(s);
export function sourceCheck(value:unknown):asserts value{
 ensure(value,409,'C03_DRIVE_SOURCE','请核对签约版本、实际交接及收回凭证');
}
export type RentDrive=RentAssignment&{
 source:DriveSource;vin:string;segmentId:string;archiveIds:string[];contractHash:string;termHash:string;
 signedSha256:string;agreementArchiveId:string;deliveryId:string;returnId:string;deliveryHash:string;
 returnHash:string;receiptId:string;receiptHash:string;digest:string;
};

// The actual release can shorten an authorization after signing. A historic
// delivery keeps its original version only if the whole drive remains covered.
export function evidenceFor({order,assignment:a,delivery:d,returned:r,receipt,supply:p,proof:w,now}:Facts):RentDrive{
 sourceCheck(a&&d&&r&&receipt&&p&&w&&a.id&&a.status==='CLOSED'&&a.endAt&&a.startAt<a.endAt&&+a.endAt<=now&&
  order.id===a.orderId&&order.customerId===a.customerId&&a.deliveryHandoverId===d.id&&a.returnHandoverId===r.id&&
  receipt.receiptId&&digest(receipt.receiptHash)&&d.id&&r.id&&d.id!==r.id&&a.startReadingKm>=0&&a.endReadingKm!==null&&a.endReadingKm>=a.startReadingKm);
 const matches=(h:Handover)=>h.orderId===a.orderId&&h.customerId===a.customerId&&h.assignmentId===a.id&&
  h.vehicleId===a.vehicleId&&digest(h.manifestHash);
 sourceCheck(matches(d)&&matches(r)&&d.status==='COMPLETED'&&d.completedAt&&+d.completedAt<=now&&d.actualAt&&
  +d.actualAt===+a.startAt&&d.readingKm===a.startReadingKm&&
  (r.readingKm===a.endReadingKm||r.type==='SWAP_RETURN'&&receipt.correctedSwap)&&
  ((r.type==='RETURN'&&r.status==='COMPLETED'&&r.completedAt&&+r.completedAt<=now&&r.actualAt&&+r.actualAt===+a.endAt)||r.type==='SWAP_RETURN'));
 // SWAP_RETURN uses the independently checked receipt time, which can differ
 // from the time proposed on the original handover.
 const t=w.term,rate=t.mode==='REVENUE_SHARE'?t.partnerRateBps:null;
 const termHash=canonicalHash(t);
 sourceCheck(p.assignmentId===a.id&&p.vehicleId===a.vehicleId&&t.vehicleId===a.vehicleId&&t.vin===p.vin&&p.segmentId&&
  w.agreementVersionId===p.agreementVersionId&&w.contentHash===p.contentHash&&digest(w.contentHash)&&digest(w.signedSha256)&&w.ownerId===p.ownerId&&
  p.archiveIds.length>0&&p.archiveIds.every(Boolean)&&a.startAt>=w.startsAt&&a.endAt<=w.endsAt);
 if(p.source==='MAIN'||p.source==='SCENE'||p.source==='RESTORE'){
  const f=p.term;
  sourceCheck(d.type===(p.source==='MAIN'?'DELIVERY':'SWAP_DELIVERY')&&f&&f.schema==='LUXURY_COOPERATION_R4'&&f.mode===t.mode&&
   f.number===t.number&&f.version===t.version&&f.vin===t.vin&&f.termHash===termHash&&p.rate===rate&&
   f.archiveVersionId===w.archiveVersionId&&f.signedSha256===w.signedSha256&&
   Date.parse(f.startsAt)<=+a.startAt&&Date.parse(f.endsAt)>=+a.endAt);
 }else sourceCheck((p.source==='DRAW'&&['DELIVERY','SWAP_DELIVERY'].includes(d.type))||
  (p.source==='DESIGNATED'&&d.type==='SWAP_DELIVERY'));
 const data={id:a.id,orderId:a.orderId,customerId:a.customerId,ownerId:w.ownerId,vehicleId:a.vehicleId,
  agreementVersionId:w.agreementVersionId,mode:t.mode,partnerRateBps:rate,startAt:+a.startAt,endAt:+a.endAt,
  source:p.source,vin:p.vin,segmentId:p.segmentId,archiveIds:p.archiveIds,contractHash:w.contentHash,termHash,
  signedSha256:w.signedSha256,agreementArchiveId:w.archiveVersionId,deliveryId:d.id,returnId:r.id,
  deliveryHash:d.manifestHash,returnHash:r.manifestHash,receiptId:receipt.receiptId,receiptHash:receipt.receiptHash};
 return {...data,digest:canonicalHash(data)};
}

export function overlaps(rows:RentDrive[]){
 const bad=new Set<string>(),refs=new Map<string,string>();
 const sorted=[...rows].sort((a,b)=>a.startAt-b.startAt||a.id.localeCompare(b.id));
 let last:RentDrive|undefined;
 for(const row of sorted){
  if(last&&row.startAt<last.endAt){bad.add(last.id);bad.add(row.id);}
  if(!last||row.endAt>last.endAt)last=row;
  for(const key of ['a:'+row.id,'h:'+row.deliveryId,'h:'+row.returnId,'r:'+row.receiptId]){
   const previous=refs.get(key);
   if(previous){bad.add(previous);bad.add(row.id);}
   refs.set(key,row.id);
  }
 }
 return bad;
}
const iso=(ms:number)=>new Date(ms).toISOString();
export type Pending={status:'OPEN'|'CHECK'|'OVERLAP'};
export function summarizePerformance(w:SignedWindow,month:string,rows:RentDrive[],pending:Pending[],asOf:number){
 const {start,end}=fixedRentMonthBounds(month),t=w.term;
 sourceCheck(t.mode==='REVENUE_SHARE');
 const conflicts=overlaps(rows);
 const issues=pending.map(p=>p.status);
 const entries=[];
 let confirmedMs=0;
 for(const v of [...rows].sort((a,b)=>a.startAt-b.startAt||a.id.localeCompare(b.id))){
  sourceCheck(v.ownerId===w.ownerId&&v.agreementVersionId===w.agreementVersionId&&v.vehicleId===t.vehicleId&&
   v.vin===t.vin&&v.mode===t.mode&&v.partnerRateBps===t.partnerRateBps&&v.startAt>=+w.startsAt&&v.endAt<=+w.endsAt&&v.endAt<=asOf);
  const from=Math.max(start,v.startAt),to=Math.min(end,v.endAt);
  if(from>=to)continue;
  if(conflicts.has(v.id)){issues.push('OVERLAP');continue;}
  confirmedMs+=to-from;
  entries.push({orderId:v.orderId,assignmentId:v.id,source:v.source,deliveredAt:iso(v.startAt),returnedAt:iso(v.endAt),
   from:iso(from),to:iso(to),durationMs:to-from,deliveryId:v.deliveryId,returnId:v.returnId,receiptId:v.receiptId,digest:v.digest});
 }
 return {ownerId:w.ownerId,agreementVersionId:w.agreementVersionId,vehicleId:t.vehicleId,vin:t.vin,plateNumber:t.plateNumber,
  number:t.number,version:t.version,month,confirmedMs,pendingCount:issues.length,open:issues.filter(s=>s==='OPEN').length,
  conflicts:issues.filter(s=>s==='OVERLAP').length,entries,asOf:iso(asOf)};
}
