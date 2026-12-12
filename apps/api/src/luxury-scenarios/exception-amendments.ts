import {sceneEndDisposition} from './service-source';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {amendedTerms,requireSignedSceneAmendment,effectiveSceneRemedy} from './amendment-proof';
import type {RemedyExtension} from './exception-timeline';

const digest=z.string().regex(/^[a-f0-9]{64}$/),id=z.string().min(1);
const scopeSchema=z.object({orderId:id,customerId:id,bookingId:id,priorQuoteId:id,priorQuoteHash:digest});
const base=scopeSchema.extend({schema:z.literal('LUXURY_FULFILLMENT_AMENDMENT_V1')});
const instant=z.number().int().safe().nonnegative();
const changeSchema=z.discriminatedUnion('kind',[
 base.extend({kind:z.literal('RETURN_EXTENSION'),previousReturnAt:instant,returnAt:instant,dailyUpgradeFen:z.number().int().min(0).max(2147483647)}).strict(),
 base.extend({kind:z.literal('PERMANENT_MAINCAR_CHANGE'),newMainCarSnapshotHash:digest}).strict()
]);
type Scope=z.infer<typeof scopeSchema>;
export function projectSignedRemedyChange(scope:Scope,raw:unknown,effectiveAt:number,previousReturnAt:number,serviceEndAt:number){
 const parsed=changeSchema.safeParse(raw);ensure(parsed.success,409,'SCENE_AMENDMENT_SOURCE');
 const change=parsed.data;
 ensure(canonicalHash(scopeSchema.parse(change))===canonicalHash(scope),409,'SCENE_AMENDMENT_SOURCE');
 if(change.kind==='PERMANENT_MAINCAR_CHANGE')return {kind:'PERMANENT_CHANGE' as const,at:effectiveAt};
 ensure(change.previousReturnAt===previousReturnAt&&change.returnAt>previousReturnAt&&change.returnAt<=serviceEndAt,409,'SCENE_AMENDMENT_SOURCE','须核对已签署的原归还时点和新归还时点');
 return {kind:'RETURN_EXTENSION' as const,returnAt:change.returnAt,dailyUpgradeFen:change.dailyUpgradeFen};
}
export async function readSignedRemedyChanges(tx:any,b:any,quote:any,asOf:number){
 let due=+b.endAt,dailyUpgradeFen=quote.snapshot.price.dailyUpgradeFen,returnSourceId=quote.id;
 const scope={orderId:b.orderId,customerId:b.customerId,bookingId:b.id,priorQuoteId:quote.id,priorQuoteHash:quote.commercialHash};
 const versions=await tx.orderTermsVersion.findMany({where:{orderId:b.orderId,effectiveAt:{lte:new Date(asOf)},quote:{change:{kind:'LUXURY_SCENE_AMENDMENT',scenarioId:b.id,status:'APPLIED'}}},orderBy:{version:'asc'}});
 const sources=[],stops=[],extensions:RemedyExtension[]=[];
 for(const v of versions){
  const src=await requireSignedSceneAmendment(tx,v.quoteId),terms=amendedTerms(src),pin=src.s.luxuryFulfillmentAmendment;
  ensure(src.booking.id===b.id&&src.order.id===b.orderId&&src.q.confirmedAt<=v.effectiveAt&&+src.change.actualCompletedAt===+v.effectiveAt&&src.proof.archiveVersionId===v.offlineArchiveVersionId&&src.q.commercialHash===v.hash&&canonicalHash(terms)===canonicalHash(v.snapshot),409,'SCENE_AMENDMENT_SOURCE');
  const effect=projectSignedRemedyChange(scope,pin,+v.effectiveAt,due,+b.serviceEndAt);
  sources.push({termsId:v.id,quoteId:src.q.id,quoteHash:v.hash,archiveVersionId:src.proof.archiveVersionId,contractId:src.proof.contractId,effectiveAt:+v.effectiveAt});
  if(effect.kind==='PERMANENT_CHANGE')stops.push({kind:effect.kind,at:effect.at,evidenceId:src.proof.archiveVersionId});
  else{
   due=effect.returnAt;dailyUpgradeFen=effect.dailyUpgradeFen;returnSourceId=v.id;
   extensions.push({at:+v.effectiveAt,sourceId:v.id,returnAt:due,dailyUpgradeFen,chargeStartAt:src.s.extensionCharge.fromAt});
  }
 }
 return {effectiveReturnAt:due,dailyUpgradeFen,effectiveReturnSourceId:returnSourceId,sources,stops,extensions,disposition:due===+b.serviceEndAt?sceneEndDisposition(b):'RESTORE_MAINCAR'};
}
export function restorationChoiceOpen(booking:{closedAt:Date|null;serviceEndAt:Date},facts:readonly {kind:string}[],effectiveDisposition:string,now:number){
 return effectiveDisposition==='RESTORE_MAINCAR'&&!booking.closedAt&&now<+booking.serviceEndAt&&!facts.some(f=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind));
}
export async function hasRestorationChoice(tx:any,ctx:any,now:number){
 const b=ctx.booking;
 if(b.closedAt||now>=+b.serviceEndAt||ctx.facts.some((f:any)=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind)))return false;
 const remedy=await effectiveSceneRemedy(tx,b);
 return restorationChoiceOpen(b,ctx.facts,remedy?.effectiveReturnDisposition??b.returnDisposition,now);
}
