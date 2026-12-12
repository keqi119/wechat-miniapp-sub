import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import PDFDocument from 'pdfkit';
import {Db} from '../src/common/db';
import {SimpleAgreementService} from '../src/partners/simple-agreements';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {resolveV31SourceIds,resolveV31Sources} from '../src/contract-terms/sources';
import {assertV31PreparationSourcesCurrent} from '../src/contract-terms/preparation';
import {canonicalHash} from '../src/customers/types';
import {VehicleChangesService} from '../src/vehicle-changes/service';
import {OrderChangesService} from '../src/order-changes/service';
import {listOfflineSwapTargets,readOfflineSwapQuotePreview} from '../src/vehicle-changes/offline-quote-preview';
import {activeSwapFixture} from './v31-swap-fixture';
import {syntheticArchive} from './v31-initial-fixture';
import {v31FixtureContent} from './v31-cooperation-fixture';

const code=(value:string)=>(error:any)=>error?.getResponse?.().error?.code===value;
async function agreementPdf(label:string){const doc=new PDFDocument(),chunks:Buffer[]=[];const done=new Promise<Buffer>(resolve=>{doc.on('data',b=>chunks.push(b));doc.on('end',()=>resolve(Buffer.concat(chunks)));});doc.text('SYNTHETIC SIMPLE COOPERATION '+label);doc.end();return done;}

test('same-owner swap freezes both current signed SIMPLE agreements and rejects stale original-car authority',{skip:process.env.NODE_ENV!=='test'},async ctx=>{
 ctx.mock.timers.enable({apis:['Date'],now:new Date('2026-11-12T02:00:00Z')});
 const db=new Db(),saved={...process.env};
 try{
  const {f,sub,target,listing}=await activeSwapFixture(db),service=new SimpleAgreementService();
  async function signed(vehicleId:string,label:string){
   const file=await f.writer.persistPdf(await agreementPdf(label),{customerId:null,name:'synthetic-'+label+'.pdf',purpose:'contract'});await db.storedFile.update({where:{id:file.id},data:{adminId:f.actor.id}});
   const binding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId}});
   const draft=await db.serial(tx=>service.save(tx,f.actor,f.owner.id,{cooperationMode:'SIMPLE',revision:0,idempotencyKey:randomUUID(),status:'DRAFT',fileIds:[file.id],vehicleIds:[vehicleId],partnerRateBps:7500,validFrom:'2026-11-01',validUntil:'2027-12-31',replacements:[{vehicleId,agreementId:binding.agreementId,revision:binding.revision}]}));
   const prepared=await db.serial(tx=>prepareElectronicDocument(tx,{kind:'COOPERATION',resourceId:draft.latestVersion.id,revision:draft.revision,idempotencyKey:randomUUID()},f.actor.id,f.writer,f.options));
   await syntheticArchive(db,f,prepared);return{draft,file,prepared};
  }
  const original=await signed(f.vehicle.id,'ORIGINAL'),replacement=await signed(target.id,'TARGET');
  const ids={ownerId:f.owner.id,cooperationVersionId:replacement.draft.latestVersion.id,vehicleId:target.id,additionalVehicleIds:[f.vehicle.id],productVersionId:listing.productVersionId!};
  const sources=await resolveV31SourceIds(db,ids);
  assert.deepEqual(sources.missing,[],'different current signed agreements belonging to one owner must permit swap sources');
  const vehicles=(sources.snapshot as any).vehicles;
  assert.deepEqual(vehicles.map((v:any)=>v.id).sort(),[f.vehicle.id,target.id].sort(),'both cars must be frozen');
  for(const [vehicleId,source]of [[f.vehicle.id,original],[target.id,replacement]] as const){
   const v=vehicles.find((v:any)=>v.id===vehicleId);
   assert.equal(v.content.scope.agreementVersionId,source.draft.latestVersion.id);
   assert.deepEqual(v.content.authorityEvidence,[{fileId:source.file.id,sha256:source.file.sha256}]);
  }
  async function rejectsOriginal(change:(tx:any)=>Promise<unknown>){
   const rollback=new Error('rollback invalid original-car source');
   await assert.rejects(db.serial(async tx=>{await change(tx);const result=await resolveV31SourceIds(tx,ids);assert.ok(result.missing.some(m=>m.field===`vehicle.${f.vehicle.id}.cooperation`));throw rollback;}),error=>error===rollback);
  }
  await rejectsOriginal(tx=>tx.partnerAgreementVehicle.delete({where:{vehicleId:f.vehicle.id}}));
  await rejectsOriginal(tx=>tx.partnerAgreementVehicle.update({where:{vehicleId:f.vehicle.id},data:{ownerId:f.platform.id}}));
  await rejectsOriginal(tx=>tx.partnerAgreement.update({where:{id:original.draft.id},data:{status:'STOPPED'}}));
  await rejectsOriginal(tx=>tx.partnerAgreement.update({where:{id:original.draft.id},data:{currentVersionId:replacement.draft.latestVersion.id}}));
  await rejectsOriginal(tx=>tx.archiveVersion.update({where:{id:original.prepared.archiveVersionId},data:{invalidatedAt:new Date()}}));
  const rollback=new Error('rollback changed agreement original');
  await assert.rejects(db.serial(async tx=>{await tx.storedFile.update({where:{id:original.file.id},data:{sha256:'b'.repeat(64)}});await assert.rejects(resolveV31SourceIds(tx,ids),code('SIMPLE_AGREEMENT_FILES'));throw rollback;}),error=>error===rollback);
  // Rebinding the original to its still-signed historical V31 agreement must not silently use SIMPLE rules.
  await rejectsOriginal(tx=>tx.partnerAgreementVehicle.update({where:{vehicleId:f.vehicle.id},data:{agreementId:f.draft.id,agreementVersionId:f.draft.latestVersion.id}}));
  ctx.mock.timers.setTime(new Date('2028-01-01T02:00:00Z').getTime());
  assert.ok((await resolveV31SourceIds(db,ids)).missing.some(m=>m.field===`vehicle.${f.vehicle.id}.cooperation`),'expired original agreement is rejected');
  ctx.mock.timers.setTime(new Date('2026-11-12T02:00:00Z').getTime());

  await db.adminUser.update({where:{id:f.actor.id},data:{staffPersonId:'synthetic-person-'+f.actor.id}});
  const swaps=new VehicleChangesService(db,()=>new Date()),context=await swaps.adminContext(db,sub.order.id,f.actor);
  const change=await swaps.create(sub.order.id,{reason:'合成跨协议同商换车',idempotencyKey:randomUUID(),expectedOrderRevision:context.orderRevision,priorTermsHash:context.priorTermsHash},f.actor);
  const row=await db.orderChange.findUniqueOrThrow({where:{id:change.id}}),targets=await db.serial(tx=>listOfflineSwapTargets(tx,change.id,{keyword:target.vin},f.actor));
  const selected=targets.items.find((v:any)=>v.vehicle.id===target.id&&v.targetListingId===listing.id);assert.ok(selected);
  const quote={pricingVersion:3,revision:row.revision,targetListingId:selected.targetListingId,targetListingRevision:selected.targetListingRevision,targetSourceHash:selected.targetSourceHash,plannedReturnAt:'2026-11-12T01:30:00Z',plannedDeliveryAt:'2026-11-12T01:45:00Z',handoverArrangement:'合成换车地点',reason:'合成同商换车',expiresAt:'2026-11-13T02:00:00Z'};
  const preview=await db.serial(tx=>readOfflineSwapQuotePreview(tx,change.id,quote,f.actor)),changes=new OrderChangesService(db,()=>new Date());
  await changes.act(change.id,'quotes',{...quote,previewHash:preview.previewHash,idempotencyKey:randomUUID()},f.actor);
  const quoted=await db.orderChange.findUniqueOrThrow({where:{id:change.id}}),reviewer=await db.adminUser.create({data:{username:randomUUID(),passwordHash:'synthetic-only',name:'合成财务复核',role:'FINANCE',staffPersonId:'synthetic-person-'+randomUUID()}});
  await db.legalDocument.create({data:{type:'ELECTRONIC_V31_VEHICLE_SWAP',version:Math.floor(Math.random()*1000000000)+1,title:'合成独立03',content:v31FixtureContent('03'),status:'PUBLISHED',confirmedBy:f.actor.id,confirmedAt:new Date()}});
  await changes.act(change.id,'review',{revision:quoted.revision,decision:'APPROVED',note:'合成独立复核',idempotencyKey:randomUUID()},reviewer);
  await changes.act(change.id,'publish',{revision:quoted.revision+1,idempotencyKey:randomUUID()},f.actor);
  const published=await db.orderChange.findUniqueOrThrow({where:{id:change.id}}),q=await db.delayQuote.findUniqueOrThrow({where:{id:published.activeQuoteId!}});
  assert.equal(published.status,'AWAITING_CONFIRMATION');
  const current=await resolveV31Sources(db,{kind:'VEHICLE_SWAP',resourceId:change.id,revision:q.revision,businessHash:q.commercialHash});assert.deepEqual(current.missing,[]);
  const frozen=(q.snapshot as any).v31Sources;assert.deepEqual(frozen.snapshot.vehicles.map((v:any)=>v.id).sort(),[f.vehicle.id,target.id].sort());
  await db.vehicle.update({where:{id:f.vehicle.id},data:{plateNumber:'合成来源变化'}});
  const changed=await resolveV31Sources(db,{kind:'VEHICLE_SWAP',resourceId:change.id,revision:q.revision,businessHash:q.commercialHash});
  assert.throws(()=>assertV31PreparationSourcesCurrent(frozen,{snapshot:changed.snapshot,hash:canonicalHash(changed.snapshot)}),code('V31_SOURCES_CHANGED'));
 }finally{await db.$disconnect();for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);}
});
