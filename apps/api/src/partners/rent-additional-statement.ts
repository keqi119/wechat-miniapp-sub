import type {Prisma,PartnerSettlementLine} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {monthlyParties} from './statement-origin';
import {postingMonth} from './rent-base-claim';
import {additionalClaimKey,additionalClaimType,type AdditionalItem} from './rent-additional-claim';
import {reviewedAdditionalRent} from './rent-additional-preview';
import {availableClaim,fresh,signedHandover,signedVehicle} from './rent-statement-source';

type Tx=Prisma.TransactionClient;

export async function additionalLine(tx:Tx,ownerId:string,input:AdditionalItem,existing?:string,approvalId?:string){
 const {sourceHash,...item}=input;
 const next=await materializeAdditional(tx,ownerId,item,existing,approvalId);
 fresh(next.line.sourceSnapshot.preview.additional.sourceHash===sourceHash);
 return next;
}

export async function materializeAdditional(tx:Tx,ownerId:string,item:Omit<AdditionalItem,'sourceHash'>,
 existing?:string,approvalId?:string){
 const {kind,...ref}=item;
 const {focus,now,identity,result:r}=await reviewedAdditionalRent(tx,ownerId,ref,approvalId);
 fresh('line' in r&&r.kind===kind);
 const {line:additional,payments,decision}=r;
 const {orderId}=identity;
 const claim=additionalClaimKey(additional.billId);
 const posting=postingMonth({...additional,grossFen:additional.cashFen+additional.depositFen},payments,+now);
 const period=await availableClaim(tx,orderId,claim,payments,posting,existing);
 const agreement=signedVehicle(ownerId,focus.proof);
 const handover=signedHandover(focus.drive);
 const preview={agreement,orderId,additional,kind,handover,payments,decision,postedMonth:period};
 const parties=await monthlyParties(tx,preview);
 const line={ownerId,orderId,category:'REVENUE',sourceType:additionalClaimType,sourceId:claim,rentClaimKey:claim,
  sourceShareAmount:additional.basisFen,payableAmount:additional.partnerFen,
  sourceSnapshot:{preview,parties,evidence:[]},evidenceFileIds:[] as string[],
  explanation:period+' · '+agreement.plateNumber+' · '+agreement.number+(kind==='RETENTION'?' 原车留用附加租金':' 付费指定租金')};
 return {line,period,partyKey:canonicalHash([parties.ownerName,parties.platformId,parties.platformName])};
}

export function replayAdditionalLine(tx:Tx,ownerId:string,stored:PartnerSettlementLine,confirmed=false){
 const snapshot=stored.sourceSnapshot as unknown as Awaited<ReturnType<typeof additionalLine>>['line']['sourceSnapshot'];
 const p=snapshot?.preview;
 fresh(p?.agreement&&p.additional?.sourceHash&&p.handover?.assignmentId);
 const {vehicleId,agreementVersionId}=p.agreement;
 return additionalLine(tx,ownerId,{vehicleId,agreementVersionId,kind:p.kind,assignmentId:p.handover.assignmentId,
  sourceHash:p.additional.sourceHash},stored.id,confirmed&&p.kind==='DESIGNATION'?p.decision.id:undefined);
}
