import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {VehicleBindingService} from '../src/partners/vehicle-binding';

const local={skip:process.env.NODE_ENV!=='test'};
const conflict=(error:any)=>error.getResponse?.().error?.code==='PARTNER_VEHICLE_AGREEMENT_CONFLICT';

async function fixture(){
 const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL}),seed=randomUUID();
 const staff=await db.adminUser.create({data:{username:'legacy-agreement-'+seed,name:'合成审批人',role:'ADMIN',staffPersonId:'synthetic-'+seed,passwordHash:'synthetic-unused'}});
 const actor={id:staff.id,role:staff.role,authVersion:staff.authVersion};
 const owners=await Promise.all(['现代合作商','旧资料合作商'].map(name=>db.vehicleOwner.create({data:{name:name+'-'+seed,address:'合成地址',createdBy:staff.id}})));
 const file=await db.storedFile.create({data:{adminId:staff.id,name:'synthetic-evidence.pdf',purpose:'evidence',mimeType:'application/pdf',size:1,sha256:'a'.repeat(64),storagePath:'synthetic-not-read'}});
 const service=new VehicleBindingService();
 async function car(){return db.vehicle.create({data:{brand:'合成',model:'旧归属守卫',title:'合成车辆-'+randomUUID(),year:2026,city:'上海',mileageKm:0}});}
 async function proposal(vehicleId:string,ownerId:string){
  return db.serial(tx=>service.submit(tx,actor,ownerId,vehicleId,{revision:0,idempotencyKey:randomUUID(),evidenceFileId:file.id}));
 }
 async function modern(vehicleId:string){
  const agreement=await db.partnerAgreement.create({data:{ownerId:owners[0].id,createdBy:staff.id,status:'ACTIVE'}});
  // Dates or missing files may block new transactions without releasing the current association.
  const version=await db.partnerAgreementVersion.create({data:{agreementId:agreement.id,ownerId:owners[0].id,version:1,status:'ACTIVE',executionMode:'OFFLINE',vehicleIds:[vehicleId],partnerRateBps:8000,title:'合成现代协议',validFrom:'2020-01-01',validUntil:'2020-12-31',contentHash:'b'.repeat(64),createdBy:staff.id}});
  await db.partnerAgreement.update({where:{id:agreement.id},data:{currentVersionId:version.id}});
  const binding=await db.partnerAgreementVehicle.create({data:{vehicleId,ownerId:owners[0].id,agreementId:agreement.id,agreementVersionId:version.id,assignedBy:staff.id}});
  return{agreement,version,binding};
 }
 const review=(vehicleId:string,ownerId:string,proposalId:string,key=randomUUID())=>db.serial(tx=>service.rebind(tx,actor,vehicleId,{ownerId,proposalId,revision:0,idempotencyKey:key}));
 return{db,owners,car,proposal,modern,review};
}

test('legacy approval rechecks a different modern holder after proposal submission and preserves every source',local,async()=>{
 const f=await fixture();try{
  const vehicle=await f.car(),proposal=await f.proposal(vehicle.id,f.owners[1].id),current=await f.modern(vehicle.id);
  await assert.rejects(f.review(vehicle.id,f.owners[1].id,proposal.id),conflict);
  assert.equal(await f.db.ownerVehicle.count({where:{vehicleId:vehicle.id}}),0);
  assert.equal(await f.db.partnerVehicleBindingHistory.count({where:{vehicleId:vehicle.id}}),0);
  assert.equal((await f.db.partnerVehicleBindingProposal.findUniqueOrThrow({where:{id:proposal.id}})).status,'SUBMITTED');
  assert.deepEqual(await f.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}}),current.binding);
  assert.deepEqual(await f.db.partnerAgreementVersion.findUniqueOrThrow({where:{id:current.version.id}}),current.version);
 }finally{await f.db.$disconnect();}
});

test('same-owner legacy approval and its replay preserve the modern canonical agreement',local,async()=>{
 const f=await fixture();try{
  const vehicle=await f.car(),current=await f.modern(vehicle.id),proposal=await f.proposal(vehicle.id,f.owners[0].id),key=randomUUID();
  const result=await f.review(vehicle.id,f.owners[0].id,proposal.id,key);
  assert.equal(result.status,'APPROVED');assert.equal(result.ownerId,f.owners[0].id);
  assert.deepEqual(await f.review(vehicle.id,f.owners[0].id,proposal.id,key),result);
  assert.equal(await f.db.partnerVehicleBindingHistory.count({where:{vehicleId:vehicle.id}}),1);
  assert.deepEqual(await f.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}}),current.binding);
  assert.deepEqual(await f.db.partnerAgreementVersion.findUniqueOrThrow({where:{id:current.version.id}}),current.version);
 }finally{await f.db.$disconnect();}
});

test('absent, stopped or detached modern history does not disable mature legacy approvals',local,async()=>{
 const f=await fixture();try{
  for(const state of ['ABSENT','STOPPED','DETACHED','VEHICLE_REMOVED']){
   const vehicle=await f.car();
   if(state!=='ABSENT'){
    const current=await f.modern(vehicle.id);
    if(state==='STOPPED')await f.db.partnerAgreement.update({where:{id:current.agreement.id},data:{status:'STOPPED'}});
    if(state==='DETACHED')await f.db.partnerAgreement.update({where:{id:current.agreement.id},data:{currentVersionId:null}});
    if(state==='VEHICLE_REMOVED')await f.db.partnerAgreementVersion.update({where:{id:current.version.id},data:{vehicleIds:[]}});
   }
   const proposal=await f.proposal(vehicle.id,f.owners[1].id),approved=await f.review(vehicle.id,f.owners[1].id,proposal.id);
   assert.equal(approved.status,'APPROVED',state);assert.equal(approved.ownerId,f.owners[1].id,state);
  }
 }finally{await f.db.$disconnect();}
});

test('inconsistent modern holder references cannot be treated as an empty association',local,async()=>{
 const f=await fixture();try{
  for(const state of ['MISSING_VERSION','WRONG_OWNER']){
   const vehicle=await f.car(),current=await f.modern(vehicle.id),proposal=await f.proposal(vehicle.id,f.owners[1].id);
   if(state==='MISSING_VERSION')await f.db.partnerAgreementVehicle.update({where:{vehicleId:vehicle.id},data:{agreementVersionId:'missing-'+randomUUID()}});
   else await f.db.partnerAgreementVersion.update({where:{id:current.version.id},data:{ownerId:f.owners[1].id}});
   await assert.rejects(f.review(vehicle.id,f.owners[1].id,proposal.id),conflict);
   assert.equal(await f.db.ownerVehicle.count({where:{vehicleId:vehicle.id}}),0);
   assert.equal(await f.db.partnerVehicleBindingHistory.count({where:{vehicleId:vehicle.id}}),0);
  }
 }finally{await f.db.$disconnect();}
});
