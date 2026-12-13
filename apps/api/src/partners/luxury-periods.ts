import {ensure} from '../common/errors';
import {readLuxuryTerms,type LuxuryVehicleTerm} from './luxury-terms';

type Exit={agreementVersionId:string;agreementId:string;ownerId:string;vehicleId:string|null;releasedAt:Date};
function until(version:any,row:LuxuryVehicleTerm,exits:Exit[]){
 let end=Date.parse(row.endsAt);
 for(const x of exits){
  if(x.agreementVersionId!==version.id||x.agreementId!==version.agreementId||x.ownerId!==version.ownerId||
   x.vehicleId!==null&&x.vehicleId!==row.vehicleId)continue;
  ensure(x.releasedAt instanceof Date&&Number.isFinite(x.releasedAt.getTime()),409,'LUXURY_TERM_EXIT','车辆退出时刻待核实');
  end=Math.min(end,x.releasedAt.getTime());
 }
 return end;
}

// The immutable electronic version is the history. The mutable binding only
// points to today's agreement and is deliberately absent from this calculation.
// Caller must supply proof obtained from requireElectronicCooperationProof.
export function readSignedWindow(version:any,vehicleId:string,proof:any,exits:Exit[]){
 const term=readLuxuryTerms(version)?.vehicles.find(v=>v.vehicleId===vehicleId);
 if(!term)return null;
 ensure(version.status==='ACTIVE'&&proof?.status==='ARCHIVED'&&proof.kind==='COOPERATION'&&proof.businessHash===version.contentHash&&
  proof.taskId&&proof.archiveVersionId&&proof.finalFile?.id&&/^[0-9a-f]{64}$/.test(proof.finalFile.sha256)&&Number.isFinite(Date.parse(proof.archivedAt)),
  409,'LUXURY_TERM_PROOF','交易约定尚无本版双方有效签署归档凭据');
 const start=Math.max(Date.parse(term.startsAt),Date.parse(proof.archivedAt)),end=until(version,term,exits);
 if(start>=end)return null;
 return {term,ownerId:version.ownerId,agreementId:version.agreementId,agreementVersionId:version.id,
  contentHash:version.contentHash,startsAt:new Date(start),endsAt:new Date(end),taskId:proof.taskId,
  archiveVersionId:proof.archiveVersionId,signedFileId:proof.finalFile.id,signedSha256:proof.finalFile.sha256};
}

// Both signing preparation and activation run after locking Vehicle rows in
// sorted order. Check against other owners too. VIN also catches a later move
// to a different vehicle id. Use the original document, never today's rate.
export async function assertLuxuryPeriods(tx:any,version:any){
 const fresh=readLuxuryTerms(version);if(!fresh)return;
 const overlaps=await tx.partnerAgreementVersion.findMany({where:{
  id:{not:version.id},executionMode:'ELECTRONIC',status:{in:['SIGNED','ACTIVE']},
  validUntil:{gte:version.validFrom},validFrom:{lte:version.validUntil},
  electronicTerms:{path:['luxury','schema'],equals:fresh.schema},
  OR:[{vehicleIds:{hasSome:version.vehicleIds}},...fresh.vehicles.map(row=>({
   electronicTerms:{path:['luxury','vehicles'],array_contains:[{vin:row.vin}]}
  }))],
 }});
 if(!overlaps.length)return;
 const exits:Exit[]=await tx.partnerCooperationExit.findMany({where:{agreementVersionId:{in:overlaps.map((v:any)=>v.id)}}});
 const vinMap=new Map(fresh.vehicles.map(t=>[t.vin,t])),idMap=new Map(fresh.vehicles.map(t=>[t.vehicleId,t]));
 for(const old of overlaps){
  const terms=readLuxuryTerms(old);
  ensure(terms,409,'LUXURY_TERM_HISTORY','原交易约定待核实');
  for(const existing of terms.vehicles){
   const start=Date.parse(existing.startsAt),end=until(old,existing,exits);
   if(start>=end)continue;
   for(const next of [vinMap.get(existing.vin),idMap.get(existing.vehicleId)]){
    ensure(!next||Date.parse(next.startsAt)>=end||Date.parse(next.endsAt)<=start,409,
     'LUXURY_TERM_OVERLAP','同一车辆已有时段重叠的交易约定，请核对有效期间或先办理实际退出');
   }
  }
 }
}

// An old form's explicit replacement is not an early termination of a signed
// per-vehicle contract. Wait for the contracted end or an actual recorded exit.
export async function assertLegacyReplacement(tx:any,binding:any,now=new Date()){
 if(!binding?.agreementVersionId||binding.releasedAt)return;
 const previous=await tx.partnerAgreementVersion.findUnique({where:{id:binding.agreementVersionId}});
 const terms=readLuxuryTerms(previous);
 if(!terms)return;
 const old=terms.vehicles.find(v=>v.vehicleId===binding.vehicleId);
 ensure(old&&Date.parse(old.endsAt)<=now.getTime(),409,'LUXURY_TERM_EXIT_REQUIRED','该车已有逐车约定，请先核实退出或等原约定到期');
}
