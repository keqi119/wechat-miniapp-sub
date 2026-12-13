import {ensure} from '../common/errors';
import type {ArchiveParty} from '../offline-documents/parties';

const unavailable='BLIND_BOX_RETENTION_LESSOR';
const message='请核对当前交付记录、实际出租方和已签配车及跨出租方确认单';
const bad=(ok:unknown)=>ensure(!!ok,409,unavailable,message);
const text=(value:unknown)=>typeof value==='string'&&value.trim().length>0;
export const crossRetentionKind='BLIND_BOX_CROSS_RETENTION' as const;
export const retentionRoles=(cross:unknown)=>cross?crossRetentionKind:'VEHICLE_SWAP' as const;

type CrossSupply={
 originalOwnerId:string;originalOwnerName:string;actualOwner:ArchiveParty;
 allocationId:string;allocationArchiveId:string;crossArchiveId:string;cooperationVersionId:string;
};

// Supplied only by the replay of B01, B02, B03 and the actual, confirmed handover.
// The owner at delivery cannot be replaced by a later binding on the same VIN.
export function requireDeliverySupply(supply:any,custody:any,original:any,owner:any):CrossSupply|null{
 const actual=supply?.actualOwner;
 bad(original?.role==='OWNER'&&text(original.partyId)&&text(original.name)&&text(owner?.id)&&
  supply?.custodyId===custody.id&&supply?.assignmentId===custody.assignmentId&&supply?.vehicleId===custody.vehicleId&&
  supply?.vin===custody.vin&&supply?.lessorId===owner.id&&actual?.partyId===owner.id&&actual?.name===owner.name&&
  actual?.subjectType===owner.subjectType&&(actual?.creditCode??null)===(owner.creditCode??null)&&
  text(supply?.allocationId)&&text(supply?.allocationArchiveId)&&text(supply?.cooperationVersionId));
 if(original.partyId===owner.id){
  bad(actual.role==='OWNER'&&original.name===owner.name&&!supply.crossArchiveId);
  return null;
 }
 bad(actual.role==='ACTUAL_OWNER'&&text(supply.crossArchiveId)&&supply.allocationArchiveId!==supply.crossArchiveId);
 return {originalOwnerId:original.partyId,originalOwnerName:original.name,actualOwner:actual,
  allocationId:supply.allocationId,allocationArchiveId:supply.allocationArchiveId,
  crossArchiveId:supply.crossArchiveId,cooperationVersionId:supply.cooperationVersionId};
}

export function retentionSigners(parties:ArchiveParty[],source:{ownerId:string;crossSupply?:CrossSupply|null}):ArchiveParty[]{
 const original=parties.find(p=>p.role==='OWNER'),cross=source.crossSupply;
 bad(original?.partyId&&parties.length===3&&parties.some(p=>p.role==='PLATFORM')&&parties.some(p=>p.role==='CUSTOMER'));
 if(!cross){
  bad(original?.partyId===source.ownerId);
  return parties;
 }
 bad(cross.originalOwnerId===original?.partyId&&cross.originalOwnerName===original?.name&&
  cross.actualOwner?.partyId===source.ownerId&&cross.actualOwner.role==='ACTUAL_OWNER'&&
  !parties.some(p=>p.partyId===source.ownerId)&&text(cross.allocationArchiveId)&&
  text(cross.crossArchiveId)&&cross.crossArchiveId!==cross.allocationArchiveId);
 return [...parties,cross.actualOwner];
}
