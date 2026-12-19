import type {Prisma} from '@prisma/client';
import {HttpException} from '@nestjs/common';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {GoodsService} from '../goods/service';
import {shanghaiDay} from '../usage/rules';
import {readModelCandidates,type CoverageProof} from './model-supply';
import {assertMainCarSnapshot,type MainCarSnapshot} from './policy';
import {eligibleMainCarStock,requireMainCarStockAgreement} from './holds';

type Tx=Prisma.TransactionClient;
type Request={id:string;revision:number;status:string;requestedStartDate:string;offerSnapshot:unknown;offerVersionId:string};
type PickCar={vehicleId:string;vehicleRevision:number;stockHash:string;idempotencyKey:string};

export async function availableModelChoices(tx:Tx,snapshot:MainCarSnapshot,startDay:string,onlyId?:string,proof?:CoverageProof,now=new Date(),findings?:import('./stock-diagnosis').StockReview){
 const rows=await readModelCandidates(tx,snapshot,startDay,onlyId,proof,now,findings);
 const choices=[];
 for(const car of rows){
  try{
   const needsPlan=car.link!=='ACTIVE';
   if(needsPlan)await requireMainCarStockAgreement(tx,car.vehicleId,startDay,1,true,true,now);
   else await eligibleMainCarStock(tx,snapshot,car.vehicleId,startDay,undefined,1,now,proof,findings);
   const stockHash=canonicalHash({selection:car.selectionHash,snapshot:snapshot.snapshotHash,needsPlan});
   choices.push({vehicleId:car.vehicleId,title:car.title,plateNumber:car.plateNumber,
    year:car.year,vehicleRevision:car.vehicleRevision,needsPlan,stockHash});
  }catch(error){
   // A changed authorization or a mismatched plan disqualifies this vehicle,
   // but must not turn connectivity failures into an empty catalogue.
   if(!(error instanceof HttpException&&[400,404,409].includes(error.getStatus())))throw error;
   const finding=findings?.get(car.vehicleId),issue=(error.getResponse() as any)?.error;
   if(finding&&!finding.blockers.length&&issue?.message)findings?.set(car.vehicleId,{...finding,blockers:[{code:issue.code,message:issue.message,target:'supply'}]});
  }
 }
 return choices;
}

async function rights(tx:Tx,actor:StaffActor,write:boolean){
 await requireCurrentStaff(tx,actor,'luxury',write);
 await requireCurrentStaff(tx,actor,'goods',write);
 await requireCurrentStaff(tx,actor,'vehicles',false);
 ensure(['ADMIN','OPERATIONS'].includes(actor.role),403,'FORBIDDEN','仅管理员和运营人员可核对实车');
}

export async function readRequestStock(tx:Tx,actor:StaffActor,requestId:string){
 await rights(tx,actor,false);
 const row=await tx.mainCarRequest.findUnique({where:{id:requestId},select:{
  id:true,revision:true,status:true,requestedStartDate:true,offerVersionId:true,offerSnapshot:true,
 }});
 ensure(row,404,'NOT_FOUND','主驾申请不存在');
 const snapshot=assertMainCarSnapshot(row.offerSnapshot);
 ensure(row.status==='IN_REVIEW'&&row.offerVersionId===snapshot.offerVersionId&&snapshot.stockMode==='MODEL'&&
  row.requestedStartDate>=shanghaiDay(new Date()),409,'MAINCAR_REVIEW_REQUIRED','请核对申请进度、来源商品和预计启用日期');
 return {requestId:row.id,revision:row.revision,offerVersionId:row.offerVersionId,requestedStartDate:row.requestedStartDate,
  items:await availableModelChoices(tx,snapshot,row.requestedStartDate)};
}

// Called only inside the request confirmation command, after locking customer
// and vehicle. A new plan and its hold must commit or roll back together.
export async function bindMatchedPlan(tx:Tx,actor:StaffActor,row:Request,snapshot:MainCarSnapshot,pick:PickCar,now=new Date()){
 await rights(tx,actor,true);
 const [car]=await availableModelChoices(tx,snapshot,row.requestedStartDate,pick.vehicleId,undefined,now);
 ensure(car&&car.vehicleRevision===pick.vehicleRevision&&car.stockHash===pick.stockHash,409,
  'REVISION_CONFLICT','车辆、共享范围或档期有变化，请重新选择实车');
 if(car.needsPlan){
  const goods=new GoodsService();
  const key=(step:string)=>hash(['maincar-match',row.id,actor.id,car.vehicleId,pick.idempotencyKey,step]);
  const slot=await goods.create(tx,actor,{vehicleId:car.vehicleId,productVersionId:snapshot.productVersionId,
   visible:true,recommended:false,sortOrder:0,revision:0,idempotencyKey:key('create')});
  await goods.publish(tx,actor,slot.id,{revision:slot.revision,idempotencyKey:key('publish')});
  await audit(tx,actor.id,'BIND_MODEL_STOCK','maincar-requests',row.id,{vehicleId:car.vehicleId,offerVersionId:row.offerVersionId,
   productVersionId:snapshot.productVersionId,listingId:slot.id,stockHash:car.stockHash});
 }
}
