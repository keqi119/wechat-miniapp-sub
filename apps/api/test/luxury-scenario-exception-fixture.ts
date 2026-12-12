import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command} from './seven-module-journey-fixtures';
import {canonicalHash} from '../src/customers/types';

export async function withAcceptedSceneSettlement(visit:(h:any,order:any,customer:any,vehicle:any,ctx:any)=>Promise<void>){
 return mainCarJourney(async(h,order,customer,vehicle)=>{
 const db:any=h.db, main=order.finalPlanSnapshot.mainCarSnapshot;
 const stage=await db.orderServiceStage.findFirstOrThrow({where:{orderId:order.id,status:'ACTIVE'}});
 const realNow=Date.now, startAt=new Date(), endAt=new Date(+startAt+3*86400000), now=+endAt+75*3600000;
 const extra=Object.create(h);Object.defineProperty(extra,'prefix',{value:randomUUID()});
 const {vehicle:sceneCar}=await mainCarSources(extra);
 try{
 const serviceEndAt=new Date(stage.endDate.toISOString().slice(0,10)+'T00:00:00+08:00');
 const scope={orderId:order.id,customerId:customer.id};
 const b=await db.luxuryScenarioBooking.create({data:{...scope,reason:'CUSTOMER_SCENE',sceneOfferVersionId:main.offerVersionId,mainCarSnapshotHash:main.snapshotHash,mainCarSnapshotJson:main,startAt,endAt,address:'本地合成',returnDisposition:'RESTORE_MAINCAR',serviceEndAt,termsSourceId:stage.id}});
 const c=await db.orderChange.create({data:{...scope,kind:'LUXURY_SCENE',leg:'OUTBOUND',scenarioId:b.id,status:'APPLIED',reason:'CUSTOMER_SCENE',createdBy:h.maker.id,priorTermsHash:stage.snapshotHash,priorTerms:{},originalAssignmentId:order.currentAssignmentId,originalContractId:(await db.contract.findFirstOrThrow({where:{...scope,kind:'SUBSCRIPTION',status:'SIGNED'}})).id,idempotencyKey:randomUUID(),requestHash:randomUUID()}});
 const snapshot={schema:'LUXURY_SCENE_V1',scenarioId:b.id,...scope,reason:b.reason,mainOwnerId:order.finalPlanSnapshot.mainCarContractSource.ownerId,mainCarSnapshotHash:main.snapshotHash,startAt:startAt.toISOString(),endAt:endAt.toISOString(),termsSourceId:stage.id,termsSourceHash:stage.snapshotHash,rule:main.scenePolicy,price:{returnDisposition:b.returnDisposition,serviceEndAt:+serviceEndAt,dailyUpgradeFen:0},mainMonthlyFen:4499900,sceneMonthlyFen:4499900,candidates:[{role:'OUTBOUND',vehicleId:sceneCar.id},{role:'RETURN',vehicleId:vehicle.id}]};
 const q=await db.delayQuote.create({data:{changeId:c.id,revision:1,status:'CONFIRMED',confirmedAt:new Date(+startAt-1000),commercialHash:canonicalHash(snapshot),snapshot,fundsSnapshot:{},createdBy:h.maker.id}});
 await db.luxuryScenarioBooking.update({where:{id:b.id},data:{confirmedOutboundQuoteId:q.id,confirmedOutboundQuoteHash:q.commercialHash}});
 const handoverId=randomUUID(),assignmentId=randomUUID();
 await db.vehicleAssignment.update({where:{id:order.currentAssignmentId},data:{status:'CLOSED',endAt:startAt,endReadingKm:501}});
 await db.vehicleAssignment.create({data:{id:assignmentId,...scope,vehicleId:sceneCar.id,changeId:c.id,deliveryHandoverId:handoverId,startAt,startReadingKm:1000}});
 await db.handover.create({data:{id:handoverId,...scope,type:'SWAP_DELIVERY',changeId:c.id,assignmentId,vehicleId:sceneCar.id,actualAt:startAt,completedAt:startAt,readingKm:1000,checklist:[],fileIds:[],manifestHash:canonicalHash({assignmentId,startAt}),status:'COMPLETED'}});
 await db.orderChange.update({where:{id:c.id},data:{activeQuoteId:q.id,targetVehicleId:sceneCar.id,deliveryHandoverId:handoverId,actualCompletedAt:startAt}});
 await db.order.update({where:{id:order.id},data:{currentAssignmentId:assignmentId,vehicleId:sceneCar.id}});
 Date.now=()=>now;
 const root='/admin/luxury/scenarios/'+b.id+'/exception',opened=await h.post(root,command(b.revision));
 const url='/admin/luxury/fulfillment-cases/'+opened.id, mine='/customer/luxury/fulfillment-cases/'+opened.id;
 const proof=await h.proof(h.maker),add={...command(0),kind:'PLATFORM_RESTORE_DELAY',startAt:endAt.toISOString(),endAt:new Date(now).toISOString(),evidenceId:proof.id};
 const [a,d]=await Promise.all([h.post(url+'/responsibilities',add),h.post(url+'/responsibilities',add)]);
 assert.deepEqual(a,d);assert.equal(a.revision,1);
 const proposal=await h.post(url+'/settlements',{...command(1),asOf:new Date(now).toISOString()});
 assert.equal(proposal.calculation.qualifiesForExit,true);assert.ok(proposal.calculation.netFen<0);
 const foreign=await mainCarCustomer(h,'另一异常客户');
 await h.reject(mine,undefined,foreign,'NOT_FOUND');
 await h.reject(url+'/responsibilities',{...add,...command(0)},h.maker,'REVISION_CONFLICT');
 const finance=await h.staff('FINANCE','异常结算独立复核'),maker=await db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}});
 const samePerson=await h.staff('FINANCE','同人财务',maker.staffPersonId),review='/admin/luxury/settlements/'+proposal.id+'/review';
 await h.reject(review,{...command(proposal.revision),sourceHash:proposal.sourceHash},samePerson,'INDEPENDENT_FINANCE_REQUIRED');
 const reviewed=await h.post(review,{...command(proposal.revision),sourceHash:proposal.sourceHash},finance);
 const respond='/customer/luxury/settlements/'+proposal.id+'/respond',accept={...command(reviewed.revision),sourceHash:proposal.sourceHash,decision:'ACCEPTED'};
 await h.reject(respond,accept,foreign,'NOT_FOUND');
 const preview=await h.post('/customer/luxury/settlements/'+proposal.id+'/recovery-preview',{sourceHash:proposal.sourceHash},customer);
 assert.equal(preview.totalAmountFen,0);
 const dto=await h.get(mine,customer);assert.ok(dto.settlements[0].availableActions.includes('respond'));
 const accepted=await h.post(respond,accept,customer);assert.equal(accepted.status,'CUSTOMER_CONFIRMED');
 await visit(h,order,customer,vehicle,{db,b,c,q,stage,scope,assignmentId,sceneCar,proof,finance,accepted,proposal,reviewed,add,url,mine,opened,a,now,endAt,serviceEndAt,startAt,foreign});
 }finally{Date.now=realNow;}
 });
}
