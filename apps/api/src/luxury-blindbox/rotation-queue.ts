import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {drawRules} from './draw-release';
import {blindBoxKind} from './reservations';
import {archivedRetention} from './retention-policy';
import {rotationTask,verifyRotationNotice} from './rotation-notice-policy';
import {rotationProof} from './rotation-policy';

type Tx=Prisma.TransactionClient;
const scope={appId:luxuryAppId,ruleVersionId:{in:[...drawRules]},
 order:{businessKind:blindBoxKind,originAppId:luxuryAppId,status:'ACTIVE'},contract:{status:'SIGNED'}} satisfies Prisma.LuxuryBlindBoxAllocationWhereInput;

export async function customerRotationInbox(tx:Tx,owner:{customerId:string;appId:string},now:Date){
 const records=await tx.luxuryBlindBoxRotationNotice.findMany({
  where:{withdrawnAt:null,customerId:owner.customerId,appId:owner.appId,issuedAt:{lte:now},exchangeAt:{gte:now},
   custody:{returnedAt:null,customerId:owner.customerId},allocation:{...scope,status:'READY',customerId:owner.customerId}},
  select:{id:true,orderId:true,customerId:true,appId:true,allocationId:true,custodyId:true,issuedAt:true,exchangeAt:true,deadlineAt:true,
   noticeDueAt:true,revision:true,candidateFingerprint:true,contentHash:true,withdrawnAt:true,payload:true,receivedAt:true,
   custody:{select:{assignmentId:true,orderId:true,contractId:true,segmentEndAt:true}},
   allocation:{select:{sourceKey:true,revision:true,orderId:true,contractId:true,startsAt:true,readinessSnapshot:true,order:{select:{currentAssignmentId:true}}}}},
  orderBy:[{exchangeAt:'asc'},{id:'asc'}],
 });
 return {items:records.flatMap(row=>{
  const a=row.allocation,c=row.custody;
  if(a.sourceKey!=='rotation:'+row.custodyId||a.orderId!==row.orderId||row.orderId!==c.orderId||a.contractId!==c.contractId||
    a.revision!==row.revision||+row.exchangeAt!==+a.startsAt||a.order.currentAssignmentId!==c.assignmentId||row.deadlineAt>=c.segmentEndAt)return [];
  const proof=rotationProof.safeParse(a.readinessSnapshot);
  if(!proof.success||proof.data.deadlineAt&&proof.data.deadlineAt!==row.deadlineAt.toISOString())return [];
  const info=verifyRotationNotice(row);
  if(proof.data.handoverLocation!==info.handoverLocation||proof.data.packageHash!==info.packageHash)return [];
  return [{id:row.id,orderId:row.orderId,allocationId:row.allocationId,revision:row.revision,
   issuedAt:row.issuedAt,receivedAt:row.receivedAt,deadlineAt:row.deadlineAt,exchangeAt:row.exchangeAt,
   location:info.handoverLocation,status:row.receivedAt?'AWAITING_DRAW':'AWAITING_RECEIPT'}];
 })};
}

export async function rotationQueue(tx:Tx,now:Date,orderId?:string){
 const rows=await tx.luxuryBlindBoxCustody.findMany({
  where:{orderId,returnedAt:null,noticeDueAt:{not:null},allocation:scope},
  select:{id:true,orderId:true,assignmentId:true,contractId:true,customerId:true,vehicleId:true,vin:true,deliveredAt:true,segmentEndAt:true,returnedAt:true,
   rotationDueAt:true,allocation:{select:{order:{select:{currentAssignmentId:true}}}}},
  orderBy:[{rotationDueAt:'asc'},{id:'asc'}],
 });
 const open=rows.filter(row=>row.assignmentId===row.allocation.order.currentAssignmentId);
 if(!open.length)return {items:[]};
 const vehicles=await tx.vehicle.findMany({where:{id:{in:open.map(c=>c.vehicleId)}},
  select:{id:true,vin:true,title:true,plateNumber:true}});
 const byId=new Map(vehicles.map(row=>[row.id,row]));
 const retained=await tx.luxuryBlindBoxRetention.groupBy({by:['custodyId'],
  where:{...archivedRetention,custodyId:{in:open.map(c=>c.id)}},_max:{endsAt:true}});
 const deadlines=new Map(retained.map(r=>[r.custodyId,r._max.endsAt]));
 const allocations=await tx.luxuryBlindBoxAllocation.findMany({
  where:{...scope,sourceKey:{in:open.map(c=>'rotation:'+c.id)},status:{in:['READY','DRAWN','CONFIRMED']}},
  select:{sourceKey:true,id:true,revision:true,orderId:true,contractId:true,customerId:true,startsAt:true,status:true,readinessSnapshot:true,
   rotationNotices:{where:{withdrawnAt:null},select:{issuedAt:true,receivedAt:true,timely:true,revision:true,deadlineAt:true}}},
 });
 const byKey=new Map(allocations.map(a=>[a.sourceKey,a]));
 const items=open.flatMap(c=>{
  const until=deadlines.get(c.id),deadlineAt=until&&until>c.rotationDueAt?until:c.rotationDueAt;
  const data=byKey.get('rotation:'+c.id);
  const a=data?.orderId===c.orderId&&data.contractId===c.contractId&&data.customerId===c.customerId?data:null;
  const parsed=rotationProof.safeParse(a?.readinessSnapshot);
  const proof=parsed.success&&(!parsed.data.deadlineAt||parsed.data.deadlineAt===deadlineAt.toISOString())?parsed.data:null;
  const latest=a?.rotationNotices.find(n=>+n.deadlineAt===+deadlineAt&&(a.status!=='READY'||n.revision===a.revision));
  const issuedAt=latest?.issuedAt??null,receivedAt=latest?.receivedAt??(proof?.notice?new Date(proof.notice.receivedAt):null);
  const timely=latest?.timely??proof?.notice?.timely??null,exchangeAt=proof?a?.startsAt??null:null;
  const task=rotationTask({deadlineAt,segmentEndAt:c.segmentEndAt,returnedAt:null,issuedAt,receivedAt,timely,exchangeAt,
   allocationStatus:a?.status??null},now);
  const current=byId.get(c.vehicleId),vehicle=current?.vin===c.vin?current:null;
  return task?[{...task,custodyId:c.id,orderId:c.orderId,vehicleId:c.vehicleId,vin:c.vin,
   plateNumber:vehicle?.plateNumber??null,title:vehicle?.title??null,deliveredAt:c.deliveredAt,
   allocationId:a?.id??null,revision:a?.revision??null,deadlineAt,exchangeAt,issuedAt,receivedAt,timely}]:[];
 });
 return {items:items.sort((a,b)=>+a.deadlineAt-+b.deadlineAt||a.custodyId.localeCompare(b.custodyId))};
}
