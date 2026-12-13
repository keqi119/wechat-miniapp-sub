import assert from 'node:assert/strict';
import test from 'node:test';
import {mainCarSources,appId} from './maincar-request-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';
import {mainCarVehicleFacts} from '../src/luxury-maincar/policy';
import {checkOfferSources} from '../src/luxury-maincar/offers';

test('vehicle model correction repairs current labels and preserves signed terms, protected identity and album',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 const env={WECHAT_MINIPROGRAM_APP_ID:process.env.WECHAT_MINIPROGRAM_APP_ID,WECHAT_ADDITIONAL_MINIPROGRAMS_JSON:process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON};
 try{
  process.env.WECHAT_MINIPROGRAM_APP_ID='test-standard';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId,secret:'synthetic-only'}]);
  await h.start();
  const old={brand:'法拉利',name:'Portorfino',modelYear:2018,powertrainType:'FUEL'};
  const model=await h.post('/admin/model-definitions',{...old,...command()});
  const {vehicle,offer}=await mainCarSources(h,model.id);
  const label=(name:string)=>'2018款 法拉利 '+name;
  await h.db.vehicle.update({where:{id:vehicle.id},data:{title:label(old.name)}});
  const spare=await h.db.vehicle.create({data:{brand:old.brand,model:old.name,modelDefinitionId:model.id,title:'礼宾专车 · 上海',year:2019,city:'上海',mileageKm:0}});
  const path='/admin/model-definitions/'+model.id;
  const vehicles='/admin/vehicles',detail=vehicles+'/'+vehicle.id;
  const album='/admin/luxury/product-versions/'+offer.productVersionId+'/album';
  const preset=await h.get(album);
  const base={scopeKey:preset.scopeKey,expectedRevision:0,idempotencyKey:command().idempotencyKey};
  await h.post(album+'/draft',{...base,content:{...preset.preset.content,headline:'上海的梧桐树'}});
  await h.post(album+'/publish',{...base,expectedRevision:1,idempotencyKey:command().idempotencyKey});
  const root='/admin/luxury/maincar-offers';
  const draft=await h.post(root,{...command(),...offer,yearMin:2018,yearMax:2018});
  const published=await h.post(root+'/'+draft.id+'/publish',command(draft.revision),h.reviewer);
  const rawOffer=await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:published.id}});
  const publicRead=()=>h.get('/public/luxury/maincar-offers/'+published.id,{id:'public',headers:{'x-miniapp-appid':appId}});
  const before=await publicRead();
  assert.equal(before.album.headline,'上海的梧桐树');
  const change={name:'Portofino',...command(model.revision)};
  const corrected=await h.post(path,change,h.maker,'PATCH');
  assert.deepEqual(await h.post(path,change,h.maker,'PATCH'),corrected);
  const actual=await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id},include:{modelDefinition:true}});
  assert.equal(actual.model,'Portofino');assert.equal(actual.title,label('Portofino'));
  assert.equal(actual.year,vehicle.year);assert.equal(actual.vin,vehicle.vin);assert.equal(actual.revision,vehicle.revision+1);
  const custom=await h.db.vehicle.findUniqueOrThrow({where:{id:spare.id}});
  assert.equal(custom.model,'Portofino');assert.equal(custom.title,spare.title);
  assert.equal(await h.db.auditLog.count({where:{action:'SYNC_MODEL_LABEL',resourceId:vehicle.id}}),1);
  const frozen=await checkOfferSources(h.db,rawOffer,true);
  assert.equal(frozen.models[0].name,old.name);assert.equal(frozen.snapshotHash,before.snapshotHash);
  assert.equal(mainCarVehicleFacts(frozen,actual).identity,true);
  for(const patch of [{id:'another'},{brand:'其他品牌'},{modelYear:2021},{name:'Portofino M'}])
   assert.equal(mainCarVehicleFacts(frozen,{...actual,modelDefinition:{...actual.modelDefinition,...patch}}).identity,false);
  const current=await publicRead();
  assert.equal(current.album.headline,before.album.headline);
  assert.equal(current.canApply,before.canApply);
  assert.equal(current.coverImageUrl,before.coverImageUrl);
  assert.equal((await h.get(album)).scopeKey,preset.scopeKey);
  assert.deepEqual(await h.db.mainCarOfferVersion.findUniqueOrThrow({where:{id:published.id}}),rawOffer);
  // Recreate an already-corrected definition with stale vehicle fields, without another edit or data migration.
  await h.db.vehicle.update({where:{id:vehicle.id},data:{brand:'旧品牌',model:old.name,title:'2018款 旧品牌 '+old.name}});
  for(const row of [await h.get(detail),...(await Promise.all(['?keyword=Portofino','?model=Portofino','?view=pricing-selection&model=Portofino','?brand='+encodeURIComponent(old.brand)].map(async q=>
    (await h.get(vehicles+q)).items.find((item:any)=>item.id===vehicle.id))))]){
   assert.ok(row);assert.equal(row.brand,old.brand);assert.equal(row.model,'Portofino');assert.equal(row.title,label('Portofino'));
  }
  assert.equal((await h.get(vehicles+'?model='+old.name)).items.some((row:any)=>row.id===vehicle.id),false);
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).model,old.name);
  await h.post(path,{name:'Portofino M',...command(corrected.revision)},h.maker,'PATCH');
  await assert.rejects(checkOfferSources(h.db,rawOffer,true));
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls,0);
 }finally{
  await h.close();
  for(const [name,val] of Object.entries(env))if(val==null)delete process.env[name];else process.env[name]=val;
 }
});
