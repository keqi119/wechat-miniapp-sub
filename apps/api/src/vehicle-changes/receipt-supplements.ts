import {canonicalHash} from '../customers/types';

type Receipt = {id:string;factHash:string;revision:number;previousEventId?:string|null;evidence?:unknown;createdAt?:Date};
type Effective = {id:string;changeId:string;factHash:string};
export function reviewMatches(parent:Effective,child:Receipt,review:any){
 const s=review?.sourceSnapshot;
 return !!s&&review.eventId===child.id&&s.changeId===parent.changeId&&s.eventId===child.id&&s.factHash===child.factHash&&s.previousEventId===parent.id&&s.previousFactHash===parent.factHash&&canonicalHash(s)===review.sourceHash;
}
function contentHashes(event:Receipt){
 return Array.isArray(event.evidence)?event.evidence.map((f:any)=>f?.sha256).filter((h:any)=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)):[];
}
export function supplementalRequest(parent:Effective,supplement:Receipt,requested:Receipt,review:any){
 if(supplement.previousEventId!==parent.id||requested.previousEventId!==parent.id||requested.revision>=supplement.revision||!reviewMatches(parent,requested,review)||review.decision!=='REQUEST_EVIDENCE'||review.disposition!=='NEEDS_EVIDENCE')return null;
 if(!supplement.createdAt||!review.reviewedAt||+supplement.createdAt<+review.reviewedAt)return null;
 const prior=contentHashes(requested);
 if(!contentHashes(supplement).some(h=>!prior.includes(h)))return null;
 return {eventId:requested.id,factHash:requested.factHash,reviewId:review.id,reviewHash:review.sourceHash};
}
export function resolvedReceiptRequest(parent:Effective,requested:Receipt,review:any,events:Receipt[],reviews:any[]){
 return events.some(supplement=>{
  const pin=supplementalRequest(parent,supplement,requested,review);
  if(!pin)return false;
  const decision=reviews.find(r=>r.eventId===supplement.id);
  const refs=decision?.sourceSnapshot?.resolvedEvidenceRequests;
  return decision?.decision==='REJECT'&&decision.disposition==='REJECTED'&&reviewMatches(parent,supplement,decision)&&Array.isArray(refs)&&refs.some(ref=>canonicalHash(ref)===canonicalHash(pin));
 });
}
