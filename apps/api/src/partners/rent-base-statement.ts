import type {Prisma,PartnerSettlementLine} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {reviewedServiceRent} from './rent-service-preview';
import {baseClaimType,postingMonth,type BaseItem} from './rent-base-claim';
import {monthlyParties} from './statement-origin';
import {availableClaim,fresh,signedHandover,signedVehicle} from './rent-statement-source';

type Tx=Prisma.TransactionClient;
// One statement line covers all stretches of this vehicle under this
// agreement on this original bill. Never persist another lessor’s rows.
export async function baseLine(tx:Tx,ownerId:string,input:BaseItem,existing?:string){
 const {month:sequence,sourceHash,...ref}=input;
 const {reader,focus,identity,now,groups}=await reviewedServiceRent(tx,ownerId,ref);
 const found=groups.find(g=>g.month.month===sequence);
 const {proof:w}=focus,{orderId}=identity;
 const t=w.term;
 fresh(found&&t.mode==='REVENUE_SHARE'&&found.month.state==='READY'&&found.month.sourceHash===sourceHash&&
  found.month.lines.some(l=>l.assignmentId===ref.assignmentId));
 const {month,payments,claim}=found;
 const posting=postingMonth(month,payments,+now);
 const period=await availableClaim(tx,orderId,claim,payments,posting,existing);
 const prior=await tx.partnerSettlementLine.findMany({where:{orderId,sourceType:baseClaimType,
  rentClaimKey:{not:null},sourceSnapshot:{path:['preview','month','billId'],equals:month.billId}},select:{sourceSnapshot:true}});
 fresh(prior.every(p=>(p.sourceSnapshot as {preview:{month:{sourceHash:string}}}).preview.month.sourceHash===sourceHash));
 const handover=[];
 for(const part of month.lines){
  const assignment=await tx.vehicleAssignment.findFirst({where:{id:part.assignmentId,orderId,vehicleId:ref.vehicleId}});
  fresh(assignment);
  const {drive:d}=assignment.id===focus.drive.id?focus:await reader.read(assignment);
  fresh(d.digest===part.digest&&d.agreementVersionId===ref.agreementVersionId&&d.ownerId===ownerId);
  handover.push(signedHandover(d));
 }
 const agreement=signedVehicle(ownerId,w);
 const preview={agreement,orderId,month,handover,payments,postedMonth:period};
 const parties=await monthlyParties(tx,preview);
 const line={ownerId,orderId,category:'REVENUE',sourceType:baseClaimType,sourceId:claim,rentClaimKey:claim,
  sourceShareAmount:month.basisFen,payableAmount:month.partnerFen,sourceSnapshot:{preview,parties,evidence:[]},evidenceFileIds:[] as string[],
  explanation:period+' · '+t.plateNumber+' · '+t.number+' 第 '+month.month+' 服务月基础租金'};
 return {line,period,partyKey:canonicalHash([parties.ownerName,parties.platformId,parties.platformName])};
}

export function replayBaseLine(tx:Tx,ownerId:string,stored:PartnerSettlementLine){
 const snapshot=stored.sourceSnapshot as unknown as Awaited<ReturnType<typeof baseLine>>['line']['sourceSnapshot'];
 const p=snapshot?.preview;
 fresh(p?.agreement&&p.month?.lines?.length);
 const {vehicleId,agreementVersionId}=p.agreement;
 return baseLine(tx,ownerId,{vehicleId,agreementVersionId,assignmentId:p.month.lines[0].assignmentId,
  month:p.month.month,sourceHash:p.month.sourceHash},stored.id);
}
