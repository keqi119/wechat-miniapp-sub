import type {LuxuryBlindBoxCustody,LuxuryBlindBoxRetention,Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {flexMillis} from './flex-policy';
import {archivedRetention} from './retention-policy';

type Tx=Prisma.TransactionClient;
type Custody=Pick<LuxuryBlindBoxCustody,'id'|'orderId'|'customerId'|'contractId'|'vehicleId'|
 'deliveryHandoverId'|'returnedAt'|'rotationDueAt'|'segmentEndAt'>;
type Verify=(tx:Tx,row:LuxuryBlindBoxRetention,id:string)=>Promise<{
 archiveVersionId:string;parties:readonly {providerSignedAt:string}[]}>;

// The base monthly payment and the separate, minute-rated rent share a VIN,
// but the payment must never itself establish permission to keep the vehicle.
export async function retainedSlot(tx:Tx,c:Custody,from:number,now:number,
 verify:Verify=async(tx,row,id)=>(await import('./retention-signing')).signedRetentionProof(tx,row,id)){
 if(c.returnedAt||from<+c.rotationDueAt||from>now||now>=+c.segmentEndAt)return null;
 const row=await tx.luxuryBlindBoxRetention.findFirst({where:{custodyId:c.id,orderId:c.orderId,vehicleId:c.vehicleId,
  ...archivedRetention,startsAt:{lte:new Date(from)},endsAt:{gt:new Date(now)}}});
 const s=row?.source as {kind?:string;deliveryId?:string;contractId?:string}|null;
 if(!row||row.status!=='EFFECTIVE'||row.orderId!==c.orderId||row.custodyId!==c.id||row.customerId!==c.customerId||
  row.vehicleId!==c.vehicleId||!row.customerConfirmedAt||!row.signedAt||!row.archiveVersionId||
  row.customerConfirmedAt>row.signedAt||row.signedAt>row.startsAt||row.startsAt<c.rotationDueAt||
  +row.startsAt>from||+row.endsAt<=now||row.endsAt>c.segmentEndAt||
  s?.kind!=='R5_RETENTION'||s.deliveryId!==c.deliveryHandoverId||s.contractId!==c.contractId)return null;
 const a=await verify(tx,row,row.archiveVersionId);
 if(a.archiveVersionId!==row.archiveVersionId||Math.max(...a.parties.map(p=>Date.parse(p.providerSignedAt)))!==+row.signedAt)return null;
 return {proof:canonicalHash({delivery:c.deliveryHandoverId,retention:row.sourceHash,archive:a.archiveVersionId}),
  until:Math.min(+row.endsAt,from+flexMillis.period)};
}
