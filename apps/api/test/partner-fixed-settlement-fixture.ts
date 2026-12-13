import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {verifyAdjustments} from './partner-fixed-rent-adjustment-fixture';
import {verifyTransfers} from './partner-statement-transfer-fixture';
import {partnerCapabilities} from '../src/partners/capabilities';
import {PartnerSettlementController} from '../src/partners/settlement-controller';
import {fixedRentPreview} from '../src/partners/fixed-rent-preview';
import {accountHash} from '../src/partners/revenue-types';

const error=(code:string)=>(e:any)=>e?.getResponse?.().error?.code===code;
const key=(revision=0)=>({revision,idempotencyKey:randomUUID()});
const actor=(admin:any)=>({admin:{id:admin.id,role:admin.role,authVersion:admin.authVersion}});
const toBJ=(ms:number)=>new Date(ms+8*3600000).toISOString().replace('Z','+08:00');

export async function verifyFixedSettlement(db:Db,ownerId:string,scope:any,unauthorized:any,otherOwner:string){
 const controller=new PartnerSettlementController(db);
 const staff=async(person= randomUUID())=>db.adminUser.create({data:{username:'rent-'+randomUUID(),
  name:'合成对账',staffPersonId:person,passwordHash:'synthetic-not-used',role:'OPERATIONS',partnerCapabilities:[...partnerCapabilities]}});
 const maker=await staff(),reviewer=await staff(),recorder=await staff(),same=await staff(recorder.staffPersonId as ReturnType<typeof randomUUID>);
 const a=actor(maker),b=actor(reviewer),c=actor(recorder);
 async function file(name:string,kind='SETTLEMENT',owner=ownerId){
  const buffer=Buffer.from('%PDF-1.4\nSYNTHETIC '+owner+' '+name+'\n%%EOF');
  return controller.upload(a,owner,{kind,idempotencyKey:randomUUID()},
    {size:buffer.length,mimetype:'application/pdf',originalname:'test.pdf',buffer} as Express.Multer.File);
 }
 const support=await file('deployment'),foreign=await file('foreign','SETTLEMENT',otherOwner);
 const accountInput={accountName:'合成合作商',bankName:'合成开户行',accountNumber:'00000000000000'};
 const account=await db.partnerAccountVersion.create({data:{ownerId,version:1,...accountInput,contentHash:accountHash(accountInput),
  status:'APPROVED',createdBy:maker.id,reviewedBy:reviewer.id,reviewedAt:new Date(),evidenceFileIds:[(await file('account','ACCOUNT')).id]}});
 const item=(input:any,digest:string,evidence=support.id)=>({input,previewDigest:digest,evidenceFileIds:[evidence]});
 const body=(line:ReturnType<typeof item>)=>({...key(),accountVersionId:account.id,items:[line]});
 const current=await fixedRentPreview(db,ownerId,scope);
 await assert.rejects(controller.fixedDraft(a,ownerId,body(item(scope,current.digest))),error('C04_MONTH_OPEN'));
 const clock=mock.method(Date,'now',()=>Date.parse('2030-12-03T03:02:01+08:00'));
 try{
  const input={...scope,month:'2030-11',events:[
   {id:'WX-A',startsAt:'2030-11-06T00:00:00+08:00',endsAt:'2030-11-10T00:00:00+08:00',kind:'SUPPLIER',
    reason:'合成维修',evidenceRef:'WX-01',noticeRef:'TZ-01',decisionRef:'RD-01',restoredRef:'HF-01'},
   {id:'WX-B',startsAt:'2030-11-11T00:00:00+08:00',endsAt:'2030-11-12T00:00:00+08:00',kind:'REVIEW',
    reason:'责任待核',evidenceRef:'WX-02',noticeRef:'TZ-02',restoredRef:'HF-02'}]};
  const preview=await fixedRentPreview(db,ownerId,input),line=item(input,preview.digest);
  const fixed=body(line);
  await assert.rejects(controller.fixedDraft({admin:unauthorized},ownerId,fixed),error('FORBIDDEN'));
  await assert.rejects(controller.fixedDraft(a,ownerId,{...fixed,payableAmount:44}),{name:'ZodError'});
  await assert.rejects(controller.fixedDraft(a,ownerId,body(item(input,'c'.repeat(64)))),error('C04_PREVIEW_CHANGED'));
  await assert.rejects(controller.fixedDraft(a,ownerId,body(item(input,preview.digest,foreign.id))),error('SETTLEMENT_EVIDENCE_REQUIRED'));
  await assert.rejects(controller.fixedDraft(a,ownerId,{...fixed,items:[line,line]}),error('C04_DUPLICATE'));
  const [one,two]=await Promise.allSettled([controller.fixedDraft(a,ownerId,fixed),controller.fixedDraft(a,ownerId,{...fixed,...key()})]);
  const drafts=[one,two].filter(r=>r.status==='fulfilled');
  assert.equal(drafts.length,1);
  const lost=one.status==='rejected'?one:two;
  assert.ok(lost.status==='rejected'&&error('C04_DUPLICATE')(lost.reason));
  const draft=(drafts[0] as PromiseFulfilledResult<any>).value;
  const winner=one.status==='fulfilled'?fixed:undefined;
  assert.equal(draft.payableAmount,2500000);assert.equal(draft.status,'DRAFT');
  if(winner)assert.equal((await controller.fixedDraft(a,ownerId,winner)).id,draft.id);
  const discarded=await controller.discardRent(a,draft.id,{...key(),reason:'合成撤回'});
  assert.equal(discarded.status,'REJECTED');
  const next={...fixed,...key()},[again,raced]=await Promise.all([controller.fixedDraft(a,ownerId,next),controller.fixedDraft(a,ownerId,next)]);
  assert.equal(raced.id,again.id);
  assert.equal((await controller.fixedDraft(a,ownerId,next)).id,again.id);
  await assert.rejects(controller.fixedDraft(a,ownerId,{...next,items:[item(input,preview.digest,foreign.id)]}),error('IDEMPOTENCY_CONFLICT'));
  await assert.rejects(controller.fixedDraft(a,ownerId,body(line)),error('C04_DUPLICATE'));
  const id=again.id,detail=await controller.detail(b,id);
  assert.equal(detail.lines[0].sourceSnapshot.parties.ownerName,(await db.vehicleOwner.findUniqueOrThrow({where:{id:ownerId}})).name);
  assert.ok(detail.lines[0].sourceSnapshot.parties.platformName);
  assert.equal(detail.lines.length,1);assert.equal(detail.lines[0].sourceType,'C02_FIXED');
  assert.equal(detail.lines[0].sourceSnapshot.preview.calculation.reviewMs,86400000);
  assert.equal(detail.c04.status,'DRAFT');assert.match(detail.c04.statementHash,/^[a-f0-9]{64}$/);
  await assert.rejects(db.partnerSettlementLine.update({where:{id:detail.lines[0].id},data:{payableAmount:1}}));
  await assert.rejects(db.partnerSettlement.update({where:{id},data:{payableAmount:1}}));
  await assert.rejects(controller.submit(a,id,key(9)),error('REVISION_CONFLICT'));
  const submitted=await controller.submit(a,id,key());
  assert.equal(submitted.status,'SUBMITTED');
  await assert.rejects(controller.discardRent(a,id,{...key(1),reason:'已提交'}),error('SETTLEMENT_IMMUTABLE'));
  const review=(revision:number)=>({...key(revision),decision:'APPROVE',reason:'合成核对完毕'});
  await assert.rejects(controller.review(b,id,review(1)),error('C04_BILATERAL_REQUIRED'));
  const agreement=await file('C04-signed'),evidence={...key(1),statementHash:detail.c04.statementHash,
   documentNumber:'TEST-C04-01',ownerSigner:'合成供车方代表',platformSigner:'合成平台代表',
   ownerAuthority:'合成授权 01',platformAuthority:'合成授权 02',confirmedAt:toBJ(Date.now()-1000),evidenceFileIds:[agreement.id]};
  await assert.rejects(controller.confirmRent(a,id,{...evidence,statementHash:'a'.repeat(64)}),error('C04_DIGEST'));
  await assert.rejects(controller.confirmRent(a,id,{...evidence,confirmedAt:toBJ(Date.now()+10000)}),error('C04_CONFIRMATION_TIME'));
  await assert.rejects(controller.confirmRent(a,id,{...evidence,evidenceFileIds:[support.id]}),error('C04_SEPARATE_EVIDENCE'));
  await assert.rejects(controller.confirmRent(c,id,{...evidence,confirmedAt:'2020-11-30T12:50:00+08:00'}),error('C04_CONFIRMATION_TIME'));
  await assert.rejects(controller.confirmRent(c,id,{...evidence,evidenceFileIds:[(await file('deployment')).id]}),error('C04_SEPARATE_EVIDENCE'));
  const [proof,duplicateProof]=await Promise.all([controller.confirmRent(c,id,evidence),controller.confirmRent(c,id,evidence)]);
  assert.deepEqual(duplicateProof,proof);
  assert.equal(proof.revision,2);assert.equal((await controller.confirmRent(c,id,evidence)).revision,2);
  await assert.rejects(db.partnerStatementConfirmation.update({where:{settlementId:id},data:{documentNumber:'MUTATED'}}));
  const signedFile=await db.storedFile.findUniqueOrThrow({where:{id:agreement.id}});
  await db.storedFile.update({where:{id:agreement.id},data:{size:signedFile.size+1}});
  await assert.rejects(controller.review(b,id,review(2)),error('SETTLEMENT_EVIDENCE_CHANGED'));
  await db.storedFile.update({where:{id:agreement.id},data:{size:signedFile.size}});
  await assert.rejects(controller.confirmRent(a,id,{...evidence,...key(2)}),error('C04_ALREADY_RECORDED'));
  await assert.rejects(controller.review(c,id,review(2)),error('SETTLEMENT_SELF_REVIEW'));
  await assert.rejects(controller.review(actor(same),id,review(2)),error('SETTLEMENT_SELF_REVIEW'));
  const result=await controller.review(b,id,review(2));
  assert.equal(result.status,'APPROVED');assert.equal(result.payableAmount,2500000);
  const checked=await controller.detail(b,id);
  assert.equal(checked.c04.status,'VERIFIED');assert.equal(checked.c04.statementHash,detail.c04.statementHash);
  assert.equal(checked.c04.confirmation.documentNumber,evidence.documentNumber);
  assert.equal(checked.payments.length,0);assert.equal(checked.lines[0].sourceSnapshot.preview.calculation.reviewCeilingFen,100000);
  await assert.rejects(controller.fixedDraft(a,ownerId,body(line)),error('C04_DUPLICATE'));
  const suspended={...input,month:'2030-10',events:[{...input.events[0],startsAt:'2030-10-01T00:00:00+08:00',endsAt:'2030-11-01T00:00:00+08:00'}]};
  const onlyStop=item(suspended,(await fixedRentPreview(db,ownerId,suspended)).digest);
  await assert.rejects(controller.fixedDraft(a,ownerId,{...body(line),items:[line,onlyStop]}),{name:'ZodError'});
  const zero=await controller.fixedDraft(a,ownerId,body(onlyStop));
  assert.equal(zero.payableAmount,0);await controller.submit(a,zero.id,key());
  const different={...evidence,...key(1),statementHash:zero.statementHash,documentNumber:'TEST-C04-02'};
  await assert.rejects(controller.confirmRent(c,zero.id,different),error('C04_PROOF_REUSED'));
  await controller.confirmRent(c,zero.id,{...different,evidenceFileIds:[(await file('C04-October')).id]});
  const approvedZero=await controller.review(b,zero.id,review(2));
  assert.equal(approvedZero.status,'APPROVED');assert.equal(approvedZero.payableAmount,0);
  await assert.rejects(controller.record(a,zero.id,{...key(3),amount:1,paidOn:'2030-12-03',reference:'TEST-NEGATIVE',
   evidenceFileIds:[(await file('not-payment','PAYMENT')).id]}),error('SETTLEMENT_PAYMENT_INVALID'));
  assert.equal(await db.partnerSettlementPayment.count({where:{ownerId}}),0);
  await verifyTransfers(db,controller,checked,a,b,c,actor(same),unauthorized,file,otherOwner);
  return await verifyAdjustments(db,controller,id,a,b,c,actor(same),unauthorized,file,evidence,foreign.id);
 }finally{clock.mock.restore();}
}
