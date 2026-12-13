import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {ZodError} from 'zod';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {fixedRentMonthBounds} from './fixed-rent-window';
import {isMonthlyMainCar} from '../luxury-subscription/monthly-policy';
import {rentEvidence} from './rent-drive-evidence';
import {reviewRequest,summarizePerformance,type Pending,type RentDrive} from './rent-performance-policy';

export async function reviewRentPerformance(tx:Prisma.TransactionClient,ownerId:string,raw:unknown){
 const {vehicleId,agreementVersionId,month}=reviewRequest.parse(raw);
 const now=new Date(),reader=rentEvidence(tx,now);
 const w=await reader.signed(ownerId,agreementVersionId,vehicleId);
 ensure(w?.term.mode==='REVENUE_SHARE',409,'C03_NOT_APPLICABLE','请选择已签署生效的逐车分成约定');
 const {start,end}=fixedRentMonthBounds(month),cutoff=Math.min(+now,end,+w.endsAt);
 ensure(cutoff>Math.max(start,+w.startsAt),409,'C03_OUTSIDE','所选月份没有已发生的有效合作时段');
 const rows=await tx.vehicleAssignment.findMany({where:{vehicleId,
  order:{originAppId:luxuryAppId,contractMode:'ELECTRONIC',businessKind:{in:['LUXURY_MAINCAR','LUXURY_BLIND_BOX']}},
  startAt:{gte:w.startsAt,lt:new Date(cutoff)},OR:[{endAt:null},{endAt:{gt:new Date(start)}}]},orderBy:[{startAt:'asc'},{id:'asc'}]});
 const monthly=new Set<string>();
 const confirmed:RentDrive[]=[],pending:Pending[]=[];
 for(const a of rows){
  // No customer identifiers or documents from unverified orders leave here.
  if(!a.endAt){
   pending.push({status:a.status==='ACTIVE'&&a.deliveryHandoverId&&!a.returnHandoverId?'OPEN':'CHECK'});continue;
  }
  if(a.endAt>w.endsAt||a.endAt>now){pending.push({status:'CHECK'});continue;}
  const clash=await tx.vehicleAssignment.findFirst({where:{id:{not:a.id},startAt:{lt:a.endAt},
   AND:[{OR:[{vehicleId},{orderId:a.orderId}]},{OR:[{endAt:null},{endAt:{gt:a.startAt}}]}]},select:{id:true}});
  if(clash){pending.push({status:'OVERLAP'});continue;}
  try{
   const {drive}=await reader.read(a);
   if(drive.ownerId!==ownerId||drive.agreementVersionId!==agreementVersionId){pending.push({status:'CHECK'});continue;}
   confirmed.push(drive);
   if(drive.source==='DRAW'||drive.source==='DESIGNATED'||isMonthlyMainCar((await reader.checkedOrder(drive.orderId)).order))monthly.add(drive.orderId);
  }catch(error){
   if(!(error instanceof ZodError||error instanceof HttpException&&[400,404,409,422].includes(error.getStatus())))throw error;
   pending.push({status:'CHECK'});
  }
 }
 const report=summarizePerformance(w,month,confirmed,pending,+now);
 const draws=report.entries.filter(e=>e.source==='DRAW').map(e=>e.assignmentId);
 const retained=new Set<string>();
 if(draws.length){
  const custody=await tx.luxuryBlindBoxCustody.findMany({where:{vehicleId,assignmentId:{in:draws}},select:{id:true,assignmentId:true}});
  const terms=await tx.luxuryBlindBoxRetention.findMany({where:{vehicleId,custodyId:{in:custody.map(c=>c.id)},
   status:{in:['EFFECTIVE','REVIEW','AWAITING_SIGNATURE']}},select:{custodyId:true}});
  const ids=new Set(terms.map(r=>r.custodyId));
  for(const c of custody)if(ids.has(c.id))retained.add(c.assignmentId);
 }
 return {...report,entries:report.entries.map(e=>({...e,canReviewBase:monthly.has(e.orderId),
  canReviewScene:e.source==='SCENE',canReviewAdditional:e.source==='DESIGNATED'||retained.has(e.assignmentId)}))};
}
