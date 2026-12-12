import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mainCarJourney} from './maincar-lifecycle-journey';

async function accepts(db:any,write:(tx:any)=>Promise<unknown>){
 const rollback=new Error('synthetic constraint probe rollback');
 try{await db.$transaction(async(tx:any)=>{await write(tx);throw rollback;});}
 catch(error:any){if(error===rollback)return true;if(String(error.message).includes('check constraint'))return false;throw error;}
 throw new Error('constraint probe did not roll back');
}
test('scene leg and capacity role cannot evade uniqueness with SQL NULL',{skip:process.env.NODE_ENV!=='test'},()=>mainCarJourney(async(h:any,order:any,customer:any,vehicle:any)=>{
 const db:any=h.db,main=order.finalPlanSnapshot.mainCarSnapshot,stage=await db.orderServiceStage.findFirstOrThrow({where:{orderId:order.id,status:'ACTIVE'}});
 const startAt=new Date(Date.now()+10*86400000),endAt=new Date(+startAt+3*86400000);
 const booking=await db.luxuryScenarioBooking.create({data:{orderId:order.id,customerId:customer.id,reason:'CUSTOMER_SCENE',sceneOfferVersionId:main.offerVersionId,mainCarSnapshotHash:main.snapshotHash,mainCarSnapshotJson:main,startAt,endAt,address:'合成约束测试',returnDisposition:'RESTORE_MAINCAR',serviceEndAt:new Date(stage.endDate.toISOString().slice(0,10)+'T00:00:00+08:00'),termsSourceId:stage.id}});
 const original=await db.contract.findFirstOrThrow({where:{orderId:order.id,kind:'SUBSCRIPTION'}});
 const leg={orderId:order.id,customerId:customer.id,scenarioId:booking.id,kind:'LUXURY_SCENE',leg:'OUTBOUND',originalAssignmentId:order.currentAssignmentId,status:'CANCELLED',priorTermsHash:stage.snapshotHash,priorTerms:{},originalContractId:original.id,reason:'CUSTOMER_SCENE',createdBy:h.maker.id,idempotencyKey:randomUUID(),requestHash:randomUUID()};
 assert.equal(await accepts(db,tx=>tx.orderChange.create({data:{...leg,leg:null}})),false,'a NULL leg must violate the scene source constraint');
 const change=await db.orderChange.create({data:leg}),quote=await db.delayQuote.create({data:{changeId:change.id,revision:1,commercialHash:randomUUID(),snapshot:{},fundsSnapshot:{},createdBy:h.maker.id}});
 assert.equal(await accepts(db,tx=>tx.vehicleHold.create({data:{kind:'LUXURY_SCENE',vehicleId:vehicle.id,orderId:order.id,scenarioId:booking.id,changeId:change.id,quoteId:quote.id,status:'RELEASED',capacityRole:null}})),false,'a NULL role must violate the scene source constraint');
}));
