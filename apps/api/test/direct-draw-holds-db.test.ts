import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {luxuryAppId} from '../src/business-scope/policy';
import {blindBoxReservationStore} from '../src/luxury-blindbox/reservations-store';
import {createBlindBoxReservation,cancelBlindBoxReservation} from '../src/luxury-blindbox/reservations';
import {readSceneOccupancy} from '../src/luxury-scenarios/inventory';
import {publishDrawDocuments,publishPerformance} from './draw-hold-fixture';
import {configure,orders,ops,optionRoute,sample,selection} from './direct-order-cases';
import {mainCarCustomer} from './maincar-request-fixture';
import {command} from './seven-module-journey-fixtures';
import {missingDocuments} from './private-documents';

test('同一 VIN · 主驾直订与 R5 抽卡并发争用、释放和改选，历史命令不能解除新占用',
 {skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice','drawFlex','launch')},t=>sample(t,async(h,c,input)=>{
  const documents:string[]=[];
  let packageId:string|undefined;
  try{
   await configure(h);
   const initial=selection(input,await h.get(optionRoute(input),c));
   const id=initial.vehicleId,car=()=>h.db.vehicle.findUniqueOrThrow({where:{id}});
   const vehicle=await car();
   const other=await mainCarCustomer(h,'合成抽卡客户');
   await h.db.wechatIdentity.create({data:{customerId:other.id,appId:luxuryAppId,openId:'capacity-'+randomUUID()}});
   const source=await publishDrawDocuments(h,new Date(),documents,true,3);
   const version=await publishPerformance(h,vehicle.modelDefinitionId,source.documents,value=>{packageId=value;},vehicle.year);
   const owner={customerId:other.id,appId:luxuryAppId};
   const startsAt=new Date(input.requestedStartDate+'T10:00:00+08:00'),expiresAt=new Date(Date.now()+3600000);
   const reserve=()=>h.db.serial((tx:any)=>createBlindBoxReservation(blindBoxReservationStore(tx),owner,{
    poolVersionId:version.id,packageHash:version.snapshotHash,vehicleId:id,segmentMonths:3,
    startsAt,expiresAt,idempotencyKey:randomUUID()},new Date()));
   const release=(item:any)=>h.db.serial((tx:any)=>cancelBlindBoxReservation(blindBoxReservationStore(tx),owner,item.id,item.revision,new Date()));
   const busy=async(kind:string)=>{
    const holds=await h.db.vehicleHold.findMany({where:{vehicleId:id,status:'HELD'}});
    assert.equal(holds.length,1);
    assert.equal(holds[0].id,(await car()).holdId);
    assert.equal(holds[0].kind,kind);
    assert.notEqual(!!holds[0].checkoutId,!!holds[0].blindBoxReservationId);
    assert.equal(holds[0].designationOfferId,null);
    return holds[0].id;
   };
   const rejected=(e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_NO_STOCK';
   const drawKind='LUXURY_BLIND_BOX_RESERVATION';
   const before=await reserve();
   const first=await busy(drawKind);
   assert.equal((await h.get(optionRoute(input),c)).items.some((v:any)=>v.id===id),false);
   assert.equal((await h.raw(orders,initial,c)).status,409);
   await release(before);
   assert.equal((await car()).holdId,null);
   const body=async()=>selection({...input,...command()},await h.get(optionRoute(input),c));
   const current=await h.post(orders,await body(),c);
   const second=await busy('MAINCAR_CHECKOUT');
   assert.notEqual(first,second);
   await assert.rejects(reserve(),rejected);
   await release(before);
   assert.equal((await car()).holdId,second);
   const occupied=await h.db.serial((tx:any)=>readSceneOccupancy(tx,[id],startsAt,new Date(+startsAt+86400000)));
   assert.ok(occupied.some((r:any)=>r.vehicleId===id),'场景换车也能看到主驾预留');
   await h.post(ops+'/'+current.id+'/review',{...command(current.revision),decision:'REJECTED',reason:'合成释放'});
   const submit=await body();
   const [direct,draw]=await Promise.allSettled([h.raw(orders,submit,c),reserve()]);
   if(direct.status==='rejected')throw direct.reason;
   if(draw.status==='rejected'&&!rejected(draw.reason))throw draw.reason;
   assert.equal(Number(direct.value.status===201)+Number(draw.status==='fulfilled'),1);
   if(draw.status==='fulfilled'){
    assert.equal(direct.value.status,409);
    await busy(drawKind);
    await release(draw.value);
   }else{
    await busy('MAINCAR_CHECKOUT');
    const placed=direct.value.data;
    await h.post(orders+'/'+placed.id+'/cancel',command(placed.revision),c);
   }
   assert.equal((await car()).holdId,null);
   assert.ok((await body()).vehicleId===id);
  }finally{
   if(packageId)await h.db.luxuryBlindBoxPackageVersion.updateMany({where:{id:packageId,status:'PUBLISHED'},data:{status:'RETIRED',retiredAt:new Date()}});
   if(documents.length)await h.db.legalDocument.updateMany({where:{id:{in:documents}},data:{status:'RETIRED'}});
  }
 }));
