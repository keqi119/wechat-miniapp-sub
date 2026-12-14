import type {PartnerSettlementLine,Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {monthlyParties} from './statement-origin';
import {postingMonth} from './rent-base-claim';
import {sceneClaimKey,sceneClaimType,type SceneItem} from './rent-scene-claim';
import {reviewedSceneRent} from './rent-scene-preview';
import {availableClaim,fresh,signedHandover,signedVehicle} from './rent-statement-source';

type Tx=Prisma.TransactionClient;

export async function sceneLine(tx:Tx,ownerId:string,input:SceneItem,existing?:string){
 const {sourceHash,quoteId,...ref}=input;
 const {focus,now,identity,result:r}=await reviewedSceneRent(tx,ownerId,ref);
 fresh(r.state==='READY');
 const item=r.entries.find(e=>e.line.quoteId===quoteId);
 fresh(item&&item.line.sourceHash===sourceHash);
 const {line:scene,payments,decision,scheduled,archiveId,obligations,bookingId}=item;
 const {orderId}=identity;
 const claim=sceneClaimKey(scene.billId);
 const posting=postingMonth({grossFen:scene.grossFen,cashFen:scene.grossFen,depositFen:0},payments,+now);
 const period=await availableClaim(tx,orderId,claim,payments,posting,existing);
 const agreement=signedVehicle(ownerId,focus.proof);
 const handover=signedHandover(focus.drive);
 const actual={from:new Date(focus.drive.startAt).toISOString(),to:new Date(focus.drive.endAt).toISOString()};
 // Preserve the confirmed cash reduction, not transient refund progress.
 const preview={agreement,orderId,scene,bookingId,archiveId,scheduled,actual,handover,payments,decision,obligations,postedMonth:period};
 const parties=await monthlyParties(tx,preview);
 const line={ownerId,orderId,category:'REVENUE',sourceType:sceneClaimType,sourceId:claim,rentClaimKey:claim,
  sourceShareAmount:scene.basisFen,payableAmount:scene.partnerFen,
  sourceSnapshot:{preview,parties,evidence:[]},evidenceFileIds:[] as string[],
  explanation:period+' · '+agreement.plateNumber+' · '+agreement.number+(scene.kind==='EXTENSION'?' 延期场景补差':' 原预约场景补差')};
 return {line,period,partyKey:canonicalHash([parties.ownerName,parties.platformId,parties.platformName])};
}

export function replaySceneLine(tx:Tx,ownerId:string,stored:PartnerSettlementLine){
 const snapshot=stored.sourceSnapshot as unknown as Awaited<ReturnType<typeof sceneLine>>['line']['sourceSnapshot'];
 const p=snapshot?.preview;
 fresh(p?.agreement&&p.scene?.sourceHash&&p.scene.quoteId&&p.handover?.assignmentId);
 const {vehicleId,agreementVersionId}=p.agreement;
 return sceneLine(tx,ownerId,{vehicleId,agreementVersionId,quoteId:p.scene.quoteId,assignmentId:p.handover.assignmentId,
  sourceHash:p.scene.sourceHash},stored.id);
}
