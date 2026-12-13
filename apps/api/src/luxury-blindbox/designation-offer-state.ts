import {randomUUID} from 'node:crypto';
import type {LuxuryBlindBoxDesignation,LuxuryBlindBoxDesignationOffer} from '@prisma/client';
import {z} from 'zod';
import {key} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import type {StockVehicle} from './candidates';
import {designatedPreview} from './designated-preview';
import {quoteDesignatedVehicle} from './designated-price';
import {initialId} from './initial-input';

export const designationHoldKind='LUXURY_BLIND_BOX_DESIGNATION';
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.number().int().min(0).max(2147483647);
export const offerInput=z.object({
 revision,expiresAt:z.iso.datetime({offset:true}).transform(v=>new Date(v)),availabilityHash:digest,previewHash:digest,
 region:z.enum(['INSIDE_OUTER_RING','OUTSIDE_OUTER_RING']),
 distanceMeters:z.number().int().nonnegative().max(2147483647),distanceEvidenceId:initialId,
 idempotencyKey:key.trim().refine(k=>!/[\x00-\x1f\x7f]/.test(k)),
}).strict().refine(v=>v.region==='INSIDE_OUTER_RING'||v.distanceMeters>0);
export const releaseInput=z.object({revision,sourceHash:digest,reason:z.string().trim().min(1).max(240)
 .refine(v=>!/[\x00-\x1f\x7f]/.test(v))}).strict();

export function ensureOfferWindow(expiresAt:Date,startsAt:Date,now:Date){
 ensure(expiresAt>now&&expiresAt<=startsAt,409,'BLIND_BOX_OFFER_WINDOW','请选择晚于现在且不晚于换出时刻的保留截止时间');
}
type Leg={role:'OUTBOUND'|'RETURN';holdId:string;stock:StockVehicle;startsAt:string;endsAt:string};
type Offer=LuxuryBlindBoxDesignationOffer;
type Availability=Parameters<typeof designatedPreview>[0];
function consistent(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_OFFER_CHANGED','预留车辆或费用有变化，请刷新申请并重新核对');
}

export function offerSource(d:LuxuryBlindBoxDesignation,a:Availability,input:z.infer<typeof offerInput>,evidence:{id:string;sha256:string}){
 const preview=designatedPreview(a,{...input,...a.window,modelId:d.modelId},evidence);
 const {source:s}=a;
 consistent(preview.sourceHash===input.previewHash&&s.customerId===d.customerId&&s.orderId===d.orderId&&s.custodyId===d.custodyId&&
  s.contractId===d.contractId&&preview.startsAt===d.startsAt.toISOString()&&preview.endsAt===d.endsAt.toISOString());
 const pair=a.bound.find(item=>item.availabilityHash===input.availabilityHash);
 consistent(pair);
 const {target,returnPlan,quote}=preview;
 const legs:Leg[]=[{role:'OUTBOUND',holdId:randomUUID(),stock:pair.target,startsAt:preview.startsAt,endsAt:preview.endsAt}];
 // For a pooled return this is only a fallback capacity unit. It must never be used as a draw result.
 if(returnPlan.kind!=='END_SEGMENT'){
  const fallback=pair.support[0];
  consistent(fallback&&fallback.id!==target.vehicleId&&fallback.id!==s.vehicleId);
  legs.push({role:'RETURN',holdId:randomUUID(),stock:fallback,startsAt:returnPlan.startsAt,endsAt:returnPlan.endsAt});
 }
 return {kind:'R4_DESIGNATION_OFFER',designationId:d.id,requestSourceHash:d.sourceHash,customerId:d.customerId,appId:d.appId,
  orderId:d.orderId,custodyId:d.custodyId,contractId:d.contractId,segmentId:s.segmentId,packageHash:s.packageHash,ownerId:s.ownerId,
  vehicleId:s.vehicleId,assignmentId:s.assignmentId,deliveryHandoverId:s.deliveryHandoverId,expiresAt:input.expiresAt.toISOString(),
  previewHash:preview.sourceHash,availabilityHash:input.availabilityHash,target,returnPlan,quote,evidence,legs,
  ...(returnPlan.kind==='END_SEGMENT'?{}:{returnDocument:'B05' as const})};
}

export function verifiedOffer(row:Offer){
 const s=row.source as ReturnType<typeof offerSource>;
 consistent(s?.kind==='R4_DESIGNATION_OFFER'&&s.designationId===row.designationId&&s.orderId===row.orderId&&
  s.customerId===row.customerId&&s.expiresAt===row.expiresAt.toISOString()&&row.createdAt<row.expiresAt&&row.expiresAt<=row.startsAt&&
  canonicalHash(s)===row.sourceHash&&s.quote?.startAt===+row.startsAt&&s.quote.endAt===+row.endsAt&&s.quote.terms?.termsSourceId===s.availabilityHash&&
  s.quote.terms.distanceEvidenceId===s.evidence?.id&&s.previewHash===canonicalHash({kind:'R4_DESIGNATED_PREVIEW',quote:s.quote,evidence:s.evidence})&&
  canonicalHash(quoteDesignatedVehicle(s.quote.terms))===canonicalHash(s.quote)&&Array.isArray(s.legs));
 const [out,back]=s.legs,plan=s.returnPlan;
 consistent(s.returnDocument===undefined||s.returnDocument==='B05'&&plan.kind!=='END_SEGMENT');
 consistent(out?.role==='OUTBOUND'&&out.startsAt===row.startsAt.toISOString()&&out.endsAt===row.endsAt.toISOString()&&
  out.stock.id!==s.vehicleId&&out.stock.id===s.target.vehicleId&&out.stock.modelId===s.target.modelId&&
  out.stock.lessorId===s.target.lessorId&&out.stock.lessorName===s.target.lessorName&&s.target.requiresB03===(s.ownerId!==out.stock.lessorId));
 if(plan.kind==='END_SEGMENT')consistent(s.legs.length===1&&s.quote.returnDisposition==='END_SEGMENT');
 else consistent(s.legs.length===2&&s.quote.returnDisposition==='RESTORE_PACKAGE'&&
  (plan.kind==='ORIGINAL_MODEL'||plan.kind==='PACKAGE_REDRAW')&&back.role==='RETURN'&&back.holdId!==out.holdId&&
  back.stock.id!==out.stock.id&&back.stock.id!==s.vehicleId&&back.startsAt===out.endsAt&&plan.startsAt===back.startsAt&&
  plan.endsAt===back.endsAt&&+new Date(back.endsAt)>+row.endsAt&&+new Date(back.endsAt)<=s.quote.terms.segmentEndAt);
 return s;
}

type Hold={id:string;vehicleId:string;orderId:string|null;kind:string;capacityRole:string|null;designationOfferId:string|null;status:string;expiresAt:Date|null};
export function assertOfferHolds(offer:Offer,holds:Hold[]){
 const {legs}=verifiedOffer(offer);
 consistent((offer.status==='HELD'||offer.status==='CONFIRMED')&&holds.length===legs.length&&legs.every(l=>holds.some(h=>h.kind===designationHoldKind&&
  h.orderId===offer.orderId&&h.designationOfferId===offer.id&&h.capacityRole===l.role&&h.status==='HELD'&&h.id===l.holdId&&
  h.vehicleId===l.stock.id&&(offer.status==='CONFIRMED'?h.expiresAt===null:h.expiresAt&&+h.expiresAt===+offer.expiresAt))));
 return legs;
}

export function offerSummary(row:Offer,now:Date){
 const {quote,target,returnPlan,returnDocument}=verifiedOffer(row);
 const status=row.status==='HELD'&&row.expiresAt<=now?'EXPIRED':row.status;
 return {id:row.id,sourceHash:row.sourceHash,revision:row.revision,status,expiresAt:row.expiresAt.toISOString(),
  createdAt:row.createdAt.toISOString(),reason:row.releaseReason,returnKind:returnPlan.kind,requiresB03:target.requiresB03,
  ...(returnDocument?{returnDocument}:{}),
  lessorName:target.lessorName,region:quote.terms.region,distanceMeters:quote.terms.distanceMeters,
  transportFen:quote.transportFen,totalFen:quote.totalFen,canPay:false};
}
