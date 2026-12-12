import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {endPartnerCooperation,unbindPartnerVehicle} from '../src/partners/cooperation-exit';
import {partnerRouteAllowed} from '../src/auth/partner-route-access';
import {hasSimpleAgreementScope,readSimpleAgreementSnapshot,SimpleAgreementService} from '../src/partners/simple-agreements';
import {readAdminVehicle} from '../src/vehicles/admin-query';

const actor={id:'operator',role:'OPERATIONS',authVersion:1};
const input={revision:7,idempotencyKey:'command-1234',reason:'合作车辆已交还'};
const now=new Date('2026-12-07T01:02:03.456Z');
const errorCode=(code:string)=>(error:any)=>error.getResponse?.().error?.code===code;
function fixture(){
 const agreement={id:'original',ownerId:'owner',currentVersionId:'v1',status:'ACTIVE',revision:7};
 const version={id:'v1',agreementId:'original',ownerId:'owner',status:'ACTIVE',vehicleIds:['a','b']};
 const binding=(vehicleId:string,agreementId='original')=>({vehicleId,ownerId:'owner',agreementId,agreementVersionId:agreementId==='original'?'v1':'v2',releasedAt:null as Date|null,revision:7});
 const vehicles=[binding('a'),binding('b'),binding('already-moved','replacement')];
 const exits:any[]=[],audits:any[]=[],commands=new Map();
 const matches=(row:any,where:any)=>Object.entries(where).every(([key,value])=>row[key]===value);
 const tx:any={
  $queryRaw:async()=>[], $executeRaw:async()=>1,
  adminUser:{findUnique:async()=>({...actor,active:true})},
  vehicleOwner:{findUnique:async()=>({id:'owner',status:'ACTIVE'})},
  partnerAgreement:{findUnique:async()=>({...agreement}),update:async({data}:any)=>{agreement.revision+=data.revision.increment;if(data.status)agreement.status=data.status;return agreement;}},
  partnerAgreementVersion:{findUnique:async()=>({...version})},
  electronicSigningTask:{findFirst:async()=>null},
  partnerAgreementVehicle:{
   findUnique:async({where}:any)=>vehicles.find(row=>matches(row,where))||null,
   findMany:async({where}:any)=>vehicles.filter(row=>matches(row,where)),
   updateMany:async({where,data}:any)=>{const selected=vehicles.filter(row=>matches(row,where));for(const row of selected){row.releasedAt=data.releasedAt;row.revision+=data.revision.increment;}return{count:selected.length};},
  },
  partnerCooperationExit:{create:async({data}:any)=>{exits.push(data);return data;},findFirst:async()=>null},
  auditLog:{create:async({data}:any)=>{audits.push(data);return data;}},
  archiveCommand:{findUnique:async({where}:any)=>commands.get(JSON.stringify(where.actorId_resourceId_action_key)),create:async({data}:any)=>{const {actorId,resourceId,action,key}=data;commands.set(JSON.stringify({actorId,resourceId,action,key}),data);return data;}},
 };
 return{tx,agreement,version,vehicles,exits,audits};
}

test('ending cooperation releases only its bindings and preserves the immutable signed version',async()=>{
 const f=fixture(),originalVersion=structuredClone(f.version);
 const receipt=await endPartnerCooperation(f.tx,actor,'owner','original',input,()=>now);
 assert.equal(f.agreement.status,'STOPPED');assert.equal(f.agreement.revision,8);
 assert.deepEqual(f.version,originalVersion);
 assert.deepEqual(f.vehicles.map(row=>[row.vehicleId,row.revision,row.releasedAt]),[['a',8,now],['b',8,now],['already-moved',7,null]]);
 assert.deepEqual(f.exits.map(row=>[row.ownerId,row.agreementId,row.agreementVersionId,row.vehicleId,row.scopeKey,row.releasedAt]),[['owner','original','v1',null,'AGREEMENT',now]]);
 assert.equal(f.audits.length,1);
 assert.deepEqual(await endPartnerCooperation(f.tx,actor,'owner','original',input,()=>new Date()),receipt);
 assert.equal(f.exits.length,1);
});

test('single-vehicle release leaves the other vehicle and agreement active',async()=>{
 const f=fixture();
 await unbindPartnerVehicle(f.tx,actor,'owner','original','a',input,()=>now);
 assert.equal(f.agreement.status,'ACTIVE');assert.equal(f.agreement.revision,8);
 assert.deepEqual(f.vehicles.map(row=>row.releasedAt),[now,null,null]);
 assert.deepEqual(f.exits.map(row=>[row.vehicleId,row.scopeKey]),[['a','VEHICLE:a']]);
 assert.equal(await readSimpleAgreementSnapshot(f.tx,'a'),null);
 assert.equal(await hasSimpleAgreementScope(f.tx,'a'),true);
 await assert.rejects(unbindPartnerVehicle(f.tx,actor,'owner','original','b',{...input,revision:6},()=>now),errorCode('REVISION_CONFLICT'));
 await assert.rejects(unbindPartnerVehicle(f.tx,actor,'owner','original','already-moved',input,()=>now),errorCode('REVISION_CONFLICT'));
});

test('both commands require current partner operators and a reason',async()=>{
 const f=fixture(),paths=['/admin/partners/owner/agreements/original/end','/admin/partners/owner/agreements/original/vehicles/a/unbind'];
 for(const path of paths){assert.equal(partnerRouteAllowed(actor,path,'POST'),true);assert.equal(partnerRouteAllowed({role:'FINANCE',partnerCapabilities:['partner.cooperation.write']},path,'POST'),false);}
 await assert.rejects(endPartnerCooperation(f.tx,actor,'owner','original',{...input,reason:' '},()=>now));
 await assert.rejects(endPartnerCooperation(f.tx,{...actor,authVersion:0},'owner','original',input,()=>now),errorCode('STAFF_SESSION_CHANGED'));
 assert.equal(f.audits.length,0);assert.equal(f.exits.length,0);
});

test('real binding keeps its revision and can move to a new agreement after operational exit',{skip:process.env.MVP_TEST_GUARD!=='local-project-v1'},async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL!);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.port==='55432'&&url.pathname==='/chundian_test');
 const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL}),suffix=randomUUID(),previous=process.env.NEW_ORDER_CONTRACT_MODE;
 process.env.NEW_ORDER_CONTRACT_MODE='OFFLINE';
 try{
  const operator=await db.adminUser.create({data:{username:'exit-'+suffix,name:'合成运营',role:'OPERATIONS',passwordHash:'synthetic'}});
  const staff={id:operator.id,role:operator.role,authVersion:operator.authVersion},service=new SimpleAgreementService();
  const createOwner=(name:string)=>db.serial(tx=>service.create(tx,staff,{profile:{name:name+suffix},idempotencyKey:randomUUID()}));
  const first=await createOwner('合成原合作商'),second=await createOwner('合成新合作商');
  const ids=await Promise.all(['a','b'].map(async model=>(await db.vehicle.create({data:{title:'合成车辆',brand:'Synthetic',model,year:2026,city:'上海',mileageKm:0}})).id));
  const file=await db.storedFile.create({data:{name:'合成协议.pdf',purpose:'contract',mimeType:'application/pdf',size:10,sha256:'a'.repeat(64),storagePath:'synthetic-no-read',adminId:staff.id}});
  const create=(ownerId:string,vehicleIds:string[],extra:Record<string,unknown>={})=>db.serial(tx=>service.save(tx,staff,ownerId,{revision:0,idempotencyKey:randomUUID(),status:'ACTIVE',fileIds:[file.id],vehicleIds,partnerRateBps:8500,...extra}));
  const original=await create(first.id,ids);
  const binding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:ids[0]}});
  const released=await db.serial(tx=>unbindPartnerVehicle(tx,staff,first.id,original.id,ids[0],{...input,revision:binding.revision},()=>now));
  assert.equal((await readSimpleAgreementSnapshot(db,ids[0])),null);
  assert.equal((await readAdminVehicle(db,staff,ids[0],now)).cooperationOwner,null);
  assert.equal((await readSimpleAgreementSnapshot(db,ids[1]))?.ownerId,first.id);
  assert.equal((await service.detail(db,staff,first.id)).vehicleCount,1);
  await assert.rejects(create(first.id,[ids[0]],{agreementId:original.id,revision:released.revision}),errorCode('COOPERATION_SCOPE_EXITED'));
  const nextFile=await db.storedFile.create({data:{name:'合成新协议.pdf',purpose:'contract',mimeType:'application/pdf',size:10,sha256:'a'.repeat(64),storagePath:'synthetic-no-read',adminId:staff.id}});
  const next=await create(second.id,[ids[0]],{fileIds:[nextFile.id]});
  const current=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:ids[0]}});
  assert.equal(current.releasedAt,null);assert.equal(current.revision,binding.revision+2);
  assert.equal((await readSimpleAgreementSnapshot(db,ids[0]))?.agreementId,next.id);
  assert.equal((await readAdminVehicle(db,staff,ids[0],now)).cooperationOwner?.id,second.id);
  await db.serial(tx=>endPartnerCooperation(tx,staff,first.id,original.id,{...input,revision:released.revision},()=>now));
  assert.equal((await readSimpleAgreementSnapshot(db,ids[1])),null);
  assert.equal((await readSimpleAgreementSnapshot(db,ids[0]))?.ownerId,second.id);
  assert.equal((await db.partnerAgreementVersion.findUniqueOrThrow({where:{id:original.currentVersionId}})).status,'ACTIVE');
 }finally{
  if(previous===undefined)delete process.env.NEW_ORDER_CONTRACT_MODE;else process.env.NEW_ORDER_CONTRACT_MODE=previous;
  await db.$disconnect();
 }
});
