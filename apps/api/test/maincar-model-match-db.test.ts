import assert from 'node:assert/strict';
import test from 'node:test';
import {currentMonthlyMainCarDocumentType,currentSceneDocumentType} from '../src/luxury-maincar/segmented-policy';
import {sceneTemplateFor} from '../src/luxury-scenarios/scene-template';
import {appId,mainCarCustomer,mainCarSources} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

test('自动匹配只绑定已授权合格实车，首次联合发布按确认范围生效，既有停供与定价开关不变',
 {skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness({countQueries:true});
 const saved={
  WECHAT_MINIPROGRAM_APP_ID:process.env.WECHAT_MINIPROGRAM_APP_ID,
  WECHAT_ADDITIONAL_MINIPROGRAMS_JSON:process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON,
  LUXURY_MAINCAR_TRANSACTIONS_ENABLED:process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED,
 };
 try{
  process.env.WECHAT_MINIPROGRAM_APP_ID='test-standard';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId,secret:'test-only'}]);
  process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED='false';
  // JourneyHarness checks the dedicated loopback test database before any writes.
  await h.start();
  const {vehicle,offer}=await mainCarSources(h);
  const previous=await h.db.productVersion.findUniqueOrThrow({where:{id:offer.productVersionId}});
  const productPath='/admin/products/'+previous.productId;
  const family=await h.get(productPath);
  const rates={3:3599900,6:3399900,12:3199900};
  const draft={
   businessKind:'LUXURY_MAINCAR',configurationVersion:3,months:3,minimumTermMonths:3,
   name:'GT 月付测试',monthlyFeeAmount:rates[3],mileagePerMonthKm:1500,excessMileagePriceAmount:1500,
   energyDescription:'能源自付',conditions:'合成主驾测试',vehicleIds:[],modelDefinitionIds:offer.modelDefinitionIds,
   scarceVehicle:true,items:[{kind:'BASE_SUBSCRIPTION'}],
  };
  const versions=productPath+'/versions';
  const termDepositAmounts={3:7500000,6:6300001,12:5800000};
  const created=await h.post(versions,{...command(family.revision),...draft,termMonthlyFees:rates,termDepositAmounts});
  await h.post(productPath+'/publish',{...command(created.revision),versionId:created.id});
  const stored=await h.db.productVersion.findUniqueOrThrow({where:{id:created.id}});
  await h.publishGoods(vehicle.id,stored.id);
  const {quarterPolicyDocumentId,scenePolicyDocumentId,...policy}=offer.policyDraft;
  for(const [id,type] of [[quarterPolicyDocumentId,currentMonthlyMainCarDocumentType],[scenePolicyDocumentId,currentSceneDocumentType]]){
   const latest=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
   await h.db.legalDocument.update({where:{id},data:{type,version:(latest._max.version??0)+1}});
  }
  const admin='/admin/luxury/maincar-offers';
  const candidate=await h.post(admin,{...command(),...offer,productVersionId:stored.id,
   policyDraft:{...policy,monthlyPolicyDocumentId:quarterPolicyDocumentId,scenePolicyDocumentId,sceneModelDefinitionIds:[]}});
  const {sceneInsurance,alternateMainCar}=await import('./luxury-scenario-fixture');
  await sceneInsurance(h,vehicle.id);
  const live=await h.post(admin+'/'+candidate.id+'/publish',command(candidate.revision),h.reviewer);

  const publicPath='/public/luxury/maincar-offers/',releases='/admin/luxury/maincar-releases/';
  const nextRates={3:3550000,6:3300000,12:3100000};
  const append=async()=>h.post(versions,{...command((await h.get(productPath)).revision),...draft,monthlyFeeAmount:nextRates[3],termMonthlyFees:nextRates,termDepositAmounts});
  const next=await append(),url=releases+next.id;
  const modelStock=url+'?stockMode=MODEL';
  const plan=()=>h.get(modelStock);

  const {ownerId}=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}});
  const add=async()=>{
   const car=await alternateMainCar(h,vehicle,ownerId);
   const file=await h.proof(h.maker,'vehicle',true);
   await h.db.vehicle.update({where:{id:car.id},data:{coverFileId:file.id,mediaFileIds:[file.id]}});
   return car.id;
  };

  const others=await Promise.all([add(),add(),add(),add()]);
  const [excluded,off,stopped]=[await add(),await add(),await add()];
  // Give the selected cars distinct multi-image galleries. Binding checks must
  // not fan out per photo, while each original still needs its own byte check.
  for(const vehicleId of others){
   const cover=(await h.db.vehicle.findUniqueOrThrow({where:{id:vehicleId}})).coverFileId!;
   const gallery=[cover];
   for(let i=0;i<3;i++)gallery.push((await h.proof(h.maker,'vehicle',true)).id);
   await h.db.vehicle.update({where:{id:vehicleId},data:{mediaFileIds:gallery}});
  }
  await h.db.vehicle.update({where:{id:off},data:{catalogPublished:false}});
  await h.publishGoods(stopped,stored.id);
  await h.db.vehicleListing.updateMany({where:{vehicleId:stopped,productVersionId:stored.id},data:{visible:false}});
  const path='/admin/luxury/inventory/vehicles/'+excluded+'/supply';
  const supply=await h.get(path);
  await h.post(path,{...command(supply.revision),vehicleRevision:supply.vehicleRevision,excluded:true,reason:'暂留本车'});
  const before=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:live.id}});
  const original=await h.get(url);
  assert.deepEqual(original.vehicles.map((v:any)=>v.id),[vehicle.id]);
  const startPreview=h.queryCount;
  const first=await plan();
  const previewQueries=h.queryCount-startPreview;
  assert.equal(first.stockMode,'MODEL');
  const selected=[vehicle.id,...others].sort();
  assert.deepEqual(first.vehicles.map((v:any)=>v.id),selected,JSON.stringify(first.vehicles.map((v:any)=>v.blockers)));
  assert.equal(first.canPublish,true,JSON.stringify(first.blockers));
  assert.equal(first.vehicles.every((v:any)=>v.action==='CREATE'),true);
  assert.deepEqual(first.skipped.map((v:any)=>v.id).sort(),[off,excluded,stopped].sort());
  assert.deepEqual(first.skipped.flatMap((v:any)=>v.blockers.map((b:any)=>b.code)).sort(),['EXCLUDED','PLAN_STOPPED','SHARED_OFF']);
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id}}),0);
  const request=(preview:any)=>({...command(preview.revision),stockMode:'MODEL',planHash:preview.planHash});
  await h.reject(url,request(original),h.maker,'REVISION_CONFLICT');
  // A partner available on the start date alone cannot cover a 30-day release.
  const {agreementVersionId}=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:others[0]}});
  const agreement=await h.db.partnerAgreementVersion.findUniqueOrThrow({where:{id:agreementVersionId}});
  const partial=new Date(Date.now()+14*86_400_000).toISOString().slice(0,10);
  try{
   await h.db.partnerAgreementVersion.update({where:{id:agreementVersionId},data:{validUntil:partial}});
   const shorter=await plan();
   assert.deepEqual(shorter.vehicles.map((v:any)=>v.id),selected.filter(id=>id!==others[0]));
   assert.ok(shorter.skipped.some((v:any)=>v.id===others[0]&&v.blockers.some((b:any)=>b.code==='AUTHORITY')));
   await h.reject(url,request(first),h.maker,'REVISION_CONFLICT');
  }finally{
   await h.db.partnerAgreementVersion.update({where:{id:agreementVersionId},data:{validUntil:agreement.validUntil}});
  }
  await h.db.vehicle.update({where:{id:others[0]},data:{catalogPublished:false}});
  await h.reject(url,request(first),h.maker,'REVISION_CONFLICT');
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id}}),0);
  await h.db.vehicle.update({where:{id:others[0]},data:{catalogPublished:true}});
  // A new private reference between preview and submit must invalidate that preview.
  const affected=others[1],gallery=(await h.db.vehicle.findUniqueOrThrow({where:{id:affected}})).mediaFileIds;
  const fileId=gallery[2];
  const prior=request(await plan());
  const {sha256}=await h.db.storedFile.findUniqueOrThrow({where:{id:fileId}});
  await h.db.vehicleInspectionFile.create({data:{vehicleId:others[1],fileId,sha256,uploadedBy:h.maker.id}});
  await h.reject(url,prior,h.maker,'REVISION_CONFLICT');
  const changed=await plan();
  assert.deepEqual(changed.vehicles.map((v:any)=>v.id),selected.filter(id=>id!==others[1]));
  assert.ok(changed.skipped.some((v:any)=>v.id===others[1]&&v.blockers.some((b:any)=>b.code==='PHOTOS')));
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id}}),0);
  const fresh=await h.proof(h.maker,'vehicle',true);
  await h.db.vehicle.update({where:{id:affected},data:{mediaFileIds:gallery.map(id=>id===fileId?fresh.id:id)}});
  const body=request(await plan());
  const startRelease=h.queryCount;
  const firstRelease=await h.post(url,body);
  const releaseQueries=h.queryCount-startRelease;
  assert.deepEqual(await h.post(url,body),firstRelease);
  assert.equal(firstRelease.stockCount,5);
  // The operator can still audit and replay the same full goods receipts.
  const createdSlots=await h.db.vehicleListing.findMany({where:{productVersionId:next.id},select:{id:true,vehicleId:true,subscriptionPlanId:true}});
  assert.equal(createdSlots.length,5);
  const receipts=await h.db.productCommand.findMany({where:{actorId:h.maker.id,action:{in:['GOODS_CREATE','GOODS_PUBLISH']}}});
  for(const entry of createdSlots){
   const recorded=receipts.map(c=>c.resultSnapshot as any).filter(r=>r.id===entry.id);
   assert.deepEqual(recorded.map(r=>r.status).sort(),['DRAFT','PUBLISHED']);
   for(const item of recorded){
    assert.equal(item.vehicle.id,entry.vehicleId);
    assert.equal(item.productVersion.id,next.id);
    assert.equal(item.subscriptionPlanId,entry.subscriptionPlanId);
    assert.equal(item.plan.id,entry.subscriptionPlanId);
    assert.equal(item.appDisplay.visible,item.status==='PUBLISHED');
   }
  }
  const approved=await h.get(admin+'/'+firstRelease.id);
  const frozen=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:firstRelease.id}});
  const target=await h.db.modelDefinition.create({data:{brand:'合成',name:h.prefix+'范围',modelYear:2024}});
  const scopeDraft=await h.post(admin+'/'+approved.id+'/scene-scope-drafts',{
   ...command(approved.revision),productVersionId:next.id,mode:'SELECTED',sceneModelDefinitionIds:[target.id],
  });
  assert.equal(scopeDraft.policyDraft.stockMode,'MODEL');
  assert.deepEqual(scopeDraft.vehicleIds,approved.vehicleIds);
  const scopePlan=await plan();
  assert.equal(scopePlan.append,false);
  assert.equal(scopePlan.baseId,scopeDraft.id);
  assert.equal(scopePlan.canPublish,true,JSON.stringify(scopePlan.blockers));
  assert.deepEqual(scopePlan.sceneModelDefinitionIds,[target.id]);
  assert.deepEqual(scopePlan.vehicles.map((car:any)=>car.id).sort(),selected);
  const startScope=h.queryCount;
  const result=await h.post(url,request(scopePlan));
  const scopeQueries=h.queryCount-startScope;
  // Fixed 8-car fixture, 5 eligible. Query budgets avoid machine-dependent timing assertions.
  const counts={previewQueries,releaseQueries,scopeQueries};
  assert.ok(Object.values(counts).every(n=>n>0)&&previewQueries<=320&&releaseQueries<=780&&scopeQueries<=560,
   '5-car release query budget exceeded or counter disabled '+JSON.stringify(counts));
  assert.equal(result.id,scopeDraft.id);
  assert.equal(result.stockMode,'MODEL');assert.equal(result.stockCount,5);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:firstRelease.id}}),frozen);
  const row=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:result.id}});
  assert.deepEqual([...row.vehicleIds].sort(),selected);
  assert.equal((row.snapshot as any).stockMode,'MODEL');
  assert.equal((row.policyDraft as any).stockMode,'MODEL');
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:live.id}}),before);
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:stored.id}})).status,'PUBLISHED');
  assert.equal(await h.db.vehicleListing.count({where:{productVersionId:next.id,status:'PUBLISHED'}}),5);
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:off}})).catalogPublished,false);
  assert.equal((await h.get(path)).excluded,true);
  const old=await h.db.vehicleListing.findFirstOrThrow({where:{vehicleId:stopped,productVersionId:stored.id}});
  assert.equal(old.visible,false);
  const customer=await mainCarCustomer(h,'主驾测试');
  // Independently recommended items can fill the first unfiltered page.
  // The model filter must expose this offer exactly once, with neither prior version.
  const forModel='modelDefinitionId='+encodeURIComponent(offer.modelDefinitionIds[0]);
  const list=await h.get(publicPath.slice(0,-1)+'?'+forModel,customer);
  assert.equal(list.total,1);
  assert.deepEqual(list.items.map((item:any)=>item.id),[result.id]);
  assert.deepEqual(list.items[0].sceneModels.map((item:any)=>item.id),[target.id]);
  assert.doesNotMatch(JSON.stringify(list),/vehicleIds|ownerId|plateNumber|stockMode/);
  // The same offer can take a newly authorized car without changing its published
  // vehicle list or monthly terms. Neither a read nor a failed allocation writes a plan.
  await h.db.vehicle.updateMany({where:{id:{in:selected}},data:{catalogPublished:false}});
  const publicOffer=()=>h.get(publicPath+result.id,customer);
  assert.equal((await publicOffer()).canApply,false);
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const checkDay=async(date=today)=>{
   const path=publicPath+result.id+'/first-use-availability?requestedStartDate='+date+'&offerSnapshotHash='+(row.snapshot as any).snapshotHash;
   const reply=await h.get(path,customer);
   assert.deepEqual(Object.keys(reply).sort(),['available','offerSnapshotHash','offerVersionId','requestedStartDate']);
   return reply.available;
  };
  assert.equal(list.items[0].firstUseDateCheck,true);
  assert.equal(await checkDay(),false);
  const later=await add();
  // Shared supply for a matching car is an explicit staff decision, never
  // the side effect of a vehicle edit or an inventory read.
  const pending=await h.db.vehicle.update({where:{id:later},data:{catalogPublished:false}});
  const shared='/admin/vehicles/'+later+'/catalog';
  const reviewSharing=()=>h.get(shared+'/readiness?modelSupply=1');
  const standardReview=await h.get(shared+'/readiness');
  assert.equal(standardReview.ready,false);
  assert.equal(standardReview.modelSupply,undefined);
  assert.equal((await h.raw(shared+'/readiness?modelSupply=1',undefined,h.finance)).status,403);
  assert.equal((await publicOffer()).canApply,false);
  await h.reject(shared+'/publish',command(pending.revision),h.maker,'CATALOG_PLAN_REQUIRED');
  const sharedReview=await reviewSharing();
  assert.equal(sharedReview.publishedPlanCount,0);
  assert.equal(sharedReview.ready,false);
  assert.equal(sharedReview.modelSupply.allowed,true,JSON.stringify(sharedReview.modelSupply.blockers));
  assert.equal(sharedReview.modelSupply.sources.some((s:any)=>s.line==='MAINCAR'&&s.version===next.version),true);
  assert.match(sharedReview.modelSupply.hash,/^[0-9a-f]{64}$/);
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:later}})).catalogPublished,false);
  const enable={...command(pending.revision),modelSupplyHash:sharedReview.modelSupply.hash,reason:'合成供车核对'};
  await h.reject(shared+'/publish',{...enable,modelSupplyHash:'f'.repeat(64)},h.maker,'REVISION_CONFLICT');
  const manual='/admin/luxury/inventory/vehicles/'+later+'/supply';
  const omit=await h.post(manual,{...command((await h.get(manual)).revision),vehicleRevision:pending.revision,excluded:true,reason:'暂停新增履约'});
  assert.equal((await reviewSharing()).modelSupply.allowed,false);
  await h.reject(shared+'/publish',enable,h.maker,'REVISION_CONFLICT');
  await h.post(manual,{...command(omit.revision),vehicleRevision:pending.revision,excluded:false,reason:'恢复资格'});
  const freshApproval=(await reviewSharing()).modelSupply;
  assert.equal(freshApproval.allowed,true);assert.notEqual(freshApproval.hash,enable.modelSupplyHash);
  await h.reject(shared+'/publish',enable,h.maker,'REVISION_CONFLICT');
  const allow={...enable,...command(pending.revision),modelSupplyHash:freshApproval.hash};
  const activated=await h.post(shared+'/publish',allow);
  assert.equal(activated.catalogPublished,true);
  assert.deepEqual(await h.post(shared+'/publish',allow),activated);
  assert.equal(await h.db.vehicleListing.count({where:{vehicleId:later}}),0);
  assert.equal((await reviewSharing()).modelSupply,undefined);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:result.id}}),row);

  const schedule=()=>h.get('/admin/vehicles/'+later+'/schedule?year='+new Date(Date.now()+8*3600000).getUTCFullYear());
  const joined=await schedule();
  assert.equal(joined.membership.main,false);
  assert.equal(joined.membership.modelScope,true);
  assert.equal(joined.membership.mainPlan,false);
  assert.deepEqual(joined.current,[]);
  const catalog=await publicOffer();
  assert.equal(catalog.canApply,true);
  assert.equal(catalog.firstUseDateCheck,true);
  assert.equal(await checkDay(),true);
  assert.equal(catalog.snapshotHash,(row.snapshot as any).snapshotHash);
  assert.equal(catalog.availableVehicleIds,undefined);
  const staff=async()=>(await h.get(admin+'?status=PUBLISHED&'+forModel)).items.find((o:any)=>o.id===result.id);
  assert.deepEqual((await staff()).availableVehicleIds,[later]);
  const listings=()=>h.db.vehicleListing.count({where:{vehicleId:later}});
  assert.equal(await listings(),0);
  const {readCandidates,readAnnualCandidates,requireSceneInventory,readSceneInventory,sceneInventoryRange}=await import('../src/luxury-scenarios/inventory');
  const {lockedCapacity}=await import('../src/luxury-scenarios/capacity');
  const {shanghaiDay}=await import('../src/usage/rules');
  const snapshot=row.snapshot as any;
  const startAt=new Date(shanghaiDay(new Date(Date.now()+10*86400000))+'T00:00:00+08:00');
  const endAt=new Date(+startAt+3*86400000);
  const range=sceneInventoryRange(new Date(),shanghaiDay(startAt),shanghaiDay(endAt));
  const available=(s=snapshot)=>h.db.$transaction(async tx=>(await readCandidates(tx,s,range)).map(c=>c.vehicleId));
  const annual=()=>h.db.$transaction(async tx=>(await readAnnualCandidates(tx,[snapshot,snapshot],range)).map(c=>c.vehicleId));
  const stockError=(error:any)=>error.getResponse()?.error?.code==='SCENE_STOCK_UNAVAILABLE';
  const book=()=>h.db.$transaction(tx=>requireSceneInventory(tx,snapshot,startAt,endAt));
  const lock=(allowModelStock:boolean,until=endAt)=>h.db.$transaction(tx=>lockedCapacity(tx,{id:'unused-scene',orderId:'unused-order'},{id:'test-change'},
   {sceneVehicleId:later,startAt,endAt:until,serviceEndAt:until,disposition:'END_SUBSCRIPTION',scene:snapshot,main:snapshot,assignment:{vehicleId:vehicle.id},allowModelStock}));
  assert.deepEqual(await available(),[later]);
  assert.deepEqual(await annual(),[later]);
  assert.deepEqual(await available({...snapshot,stockMode:undefined}),[]);
  assert.deepEqual(await available({...snapshot,productHash:'mismatch'}),[]);
  await book();
  await assert.rejects(()=>lock(false));
  // A clean test database has no pre-existing scene signing template. Seed
  // only this fixture, without depending on another journey having run first.
  const type=sceneTemplateFor(snapshot);
  const previousScene=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
  const template=await h.db.legalDocument.create({data:{
   type,title:'合成换用模板',version:(previousScene._max.version??0)+1,status:'PUBLISHED',
   confirmedBy:h.reviewer.id,confirmedAt:new Date(),publishedAt:new Date(),
   content:JSON.stringify({schema:type,body:'仅供隔离核对',requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']})
  }});
  try{
   assert.deepEqual((await lock(true)).candidates.map(c=>c.vehicleId),[later]);
  }finally{
   await h.db.legalDocument.delete({where:{id:template.id}});
  }
  const stockPath='/admin/luxury/scene-stock?modelIds='+offer.modelDefinitionIds[0]+'&startDate='+range.fromDate+'&days=3';
  const readStock=()=>h.get(stockPath);
  assert.equal((await h.raw(stockPath,undefined,h.finance)).status,403);
  assert.equal((await h.raw(stockPath.replace('days=3','days=2'))).status,400);
  assert.equal((await h.raw(stockPath.replace('days=3','days=15'))).status,400);
  const stock=await readStock();
  assert.equal(stock.startDate,range.fromDate);assert.equal(stock.days,3);
  assert.equal(stock.items.length,1);
  assert.equal(stock.items[0].modelId,offer.modelDefinitionIds[0]);
  assert.ok(stock.items[0].registered>=9);
  assert.deepEqual(stock.items[0].dailyRates,[180000]);
  assert.equal(stock.items[0].available,1);
  assert.doesNotMatch(JSON.stringify(stock),/vehicleId|plateNumber|ownerId|fileId|holdId|vin"/i);
  const insurance=await h.db.insurancePolicyVersion.findFirstOrThrow({where:{vehicleIds:{has:later}}});
  const changeEnd=(endAt:Date)=>h.db.insurancePolicyVersion.update({where:{id:insurance.id},data:{endAt}});
  await changeEnd(endAt);
  // Suitable for the short scene below, not for the full initial paid period.
  assert.equal(await checkDay(),false);
  const forecast=()=>h.db.$transaction(tx=>readSceneInventory(tx,snapshot,range));
  assert.deepEqual((await forecast()).days.map(d=>d.availableVehicleCount),[1,1,1,0]);
  await book();
  await changeEnd(new Date(+endAt-1));
  await assert.rejects(book,stockError);
  await assert.rejects(()=>lock(true),(error:any)=>error.getResponse()?.error?.code==='SCENE_INSURANCE_UNAVAILABLE');
  assert.deepEqual((await forecast()).days.map(d=>d.availableVehicleCount),[1,1,0,0]);
  await changeEnd(insurance.endAt);
  assert.equal(await listings(),0);
  const requests='/customer/luxury/maincar-requests';
  const ask=await h.post(requests,{...command(),offerVersionId:result.id,requestedStartDate:new Date(Date.now()+14*86400000).toISOString().slice(0,10),
   billingPolicy:'MAINCAR_30D_PREPAID_V1',subscriptionMonths:6,offerSnapshotHash:catalog.snapshotHash,
   consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]},customer);
  const ops='/admin/luxury/maincar-requests/'+ask.id;
  const review=await h.post(ops+'/review',{...command(ask.revision),decision:'IN_REVIEW',note:'合成核验'});
  const choices=()=>h.get(ops+'/eligible-stock');
  assert.equal((await h.raw(ops+'/eligible-stock',undefined,h.finance)).status,403);
  assert.equal(review.stockMode,'MODEL');
  const candidates=await choices();
  assert.equal(candidates.items.length,1);
  const car=candidates.items[0];
  assert.equal(car.vehicleId,later);
  assert.equal(car.needsPlan,true);
  assert.doesNotMatch(JSON.stringify(car),/customer|vin":|fileId|holdId|proof|insurancePolicy/i);
  const confirm=ops+'/confirm-first-vehicle';
  const input={...command(review.revision),vehicleId:later,vehicleRevision:car.vehicleRevision,stockHash:car.stockHash};
  await h.reject(confirm,{...input,subscriptionPlanId:'forged'},h.maker,'VALIDATION');
  await h.reject(confirm,{...input,stockHash:'0'.repeat(64)},h.maker,'REVISION_CONFLICT');
  const auth='/admin/luxury/inventory/vehicles/'+later+'/supply';
  const grant=await h.get(auth);
  const hidden=await h.post(auth,{...command(grant.revision),vehicleRevision:grant.vehicleRevision,excluded:true,reason:'合成留车'});
  const heldOut=await schedule();
  assert.deepEqual(await annual(),[]);
  assert.equal((await readStock()).items[0].available,0);
  assert.deepEqual(await available(),[]);
  await assert.rejects(book,stockError);
  assert.equal(heldOut.membership.modelScope,true);
  assert.ok(heldOut.current.includes('EXCLUDED'));
  assert.equal((await choices()).items.length,0);
  await h.reject(confirm,input,h.maker,'REVISION_CONFLICT');
  assert.equal(await listings(),0);
  await h.post(auth,{...command(hidden.revision),vehicleRevision:grant.vehicleRevision,excluded:false,reason:'恢复授权'});
  const latest=(await choices()).items[0];
  assert.notEqual(latest.stockHash,car.stockHash);
  await h.reject(confirm,input,h.maker,'REVISION_CONFLICT');
  const choice={...input,...command(review.revision),stockHash:latest.stockHash};
  const assigned=await h.post(confirm,choice);
  assert.deepEqual(await h.post(confirm,choice),assigned);
  assert.equal(await listings(),1);
  const application=await h.db.application.findUniqueOrThrow({where:{id:assigned.applicationId}});
  const hold=await h.db.vehicleHold.findUniqueOrThrow({where:{applicationId:application.id}});
  assert.equal(hold.status,'HELD');assert.equal(hold.vehicleId,later);
  const reserved=await schedule();
  await assert.rejects(book,stockError);
  assert.deepEqual((await forecast()).days.map(d=>d.availableVehicleCount),[0,0,0,0]);
  assert.equal(reserved.membership.mainPlan,true);
  assert.equal(reserved.membership.modelScope,true);
  assert.ok(reserved.current.includes('HELD'));
  assert.equal((application.mainCarSnapshot as any).vehicleIds.includes(later),false);
  const quote=await h.get('/admin/applications/'+application.id+'/final-plan-defaults');
  assert.equal(quote.source.productVersionId,next.id);
  assert.equal(quote.values.monthlyFeeAmount,nextRates[6]);assert.equal(quote.values.depositAmount,termDepositAmounts[6]);
  // The real first car was admitted after this customer's offer was published.
  // Quoting works only if the same person can still reach the application.
  const appPath='/customer/applications/'+application.id,recordPath='/customer/records/applications/'+application.id;
  const direct=await h.get(appPath,customer);
  assert.equal(direct.id,application.id);
  assert.equal((await h.get(recordPath,customer)).id,application.id);
  const mine=await h.get('/customer/records/applications',customer);
  assert.equal(mine.items.filter((item:any)=>item.id===application.id).length,1);
  assert.equal((await h.get('/customer/dashboard',customer)).application?.id,application.id);
  const stranger=await mainCarCustomer(h,'另外一位客户');
  await h.reject(appPath,undefined,stranger,'NOT_FOUND');
  await h.reject(recordPath,undefined,stranger,'NOT_FOUND');
  assert.ok(!(await h.get('/customer/records/applications',stranger)).items.some((item:any)=>item.id===application.id));
  assert.equal((await publicOffer()).canApply,false);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:result.id}}),row);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls+h.realSmsSends,0);
 }finally{
  await h.close();
  for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});
