import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {PartnerFinanceWorkspaceController,PartnerSettlementController} from '../src/partners/settlement-controller';
import {rejectLegacyReceipt} from '../src/partners/statement-transfer-receipts';
import {partnerCapabilities} from '../src/partners/capabilities';

const error=(code:string)=>(e:any)=>e?.getResponse?.().error?.code===code;
const key=(revision:number)=>({revision,idempotencyKey:randomUUID()});

export async function verifyTransfers(db:Db,controller:PartnerSettlementController,checked:any,
 a:any,b:any,c:any,alias:any,unauthorized:any,upload:(name:string,kind?:string,owner?:string)=>Promise<any>,otherOwner:string){
 const {id,ownerId}=checked,lineId=checked.lines[0].id;
 const suffix=randomUUID(),requestedAt='2030-12-03T03:02:00+08:00',queriedAt='2030-12-03T03:02:01+08:00';
 const file=async(name:string,owner=ownerId)=>(await upload(name,'PAYMENT',owner)).id;
 const instruction=await file('bank application'),failed=await file('settled failure'),receipt=await file('receipt #1');
 const draft={...key(3),transactionId:'TX-1-'+suffix,applicant:'模拟申请人',channel:'测试渠道',requestedAt,evidenceFileIds:[instruction],
  allocations:[{lineId,amountFen:1000000,dueOn:'2030-12-07',dueBasis:'逐车原件付款条件'}]};
 const q=(revision:number,outcome:string,evidence:string)=>({...key(revision),outcome,queriedAt,queryRef:randomUUID(),note:'模拟线下回查',evidenceFileIds:[evidence]});
 const paid=(revision:number,evidence=receipt)=>({...q(revision,'PAID',evidence),paidAt:queriedAt,amountFen:1000000,receipt:'Bank-1-'+suffix});
 const decision=(revision:number,observationId:string,decision='APPROVE')=>({...key(revision),observationId,decision,reason:'合成复核记录'});
 const portal=new PartnerFinanceWorkspaceController(db);
 const grant=await db.partnerPortalAccess.create({data:{ownerId,accessVersion:1,status:'ENABLED',displayName:'合成只读授权',
  mobileHash:randomUUID(),maskedMobile:'***',bindingMethod:'REVIEWED',reviewedBy:b.admin.id,reviewedAt:new Date()}});
 const viewer={partnerPortalSession:await db.partnerPortalSession.create({data:{id:randomUUID(),mode:'PARTNER_READONLY',
  mobileHash:grant.mobileHash!,maskedMobile:'***',csrfToken:randomUUID(),expiresAt:new Date(Date.now()+3600000),consentSnapshot:[],
  scopeSnapshot:[{accessId:grant.id,ownerId,accessVersion:1}]}})};
 const ownerSummary=async()=>{
  const items=await portal.settlements(viewer,ownerId),current=items.find((x:any)=>x.id===id);
  const detail=await portal.settlement(viewer,ownerId,id);
  assert.ok(current?.paymentProgress);assert.deepEqual(current.paymentProgress,detail.paymentProgress);
  const admin=(await controller.list(b,ownerId)).find((x:any)=>x.id===id);
  assert.deepEqual(admin?.paymentProgress,current.paymentProgress);
  for(const key of [suffix,'transactionId','receiptSha256','proofHash','evidenceFileIds','transfers','00000000000000'])
   assert.ok(!JSON.stringify([current,detail]).includes(key));
  return detail.paymentProgress;
 };
 await assert.rejects(portal.settlement(viewer,otherOwner,id),error('PARTNER_ACCESS_DENIED'));
 const summary=async()=>{const result=await controller.detail(b,id);return result.c04.balance;};
 const begin=(body:any)=>controller.startTransfer(c,id,body);
 await assert.rejects(controller.record(a,id,{...key(3),amount:2500000,paidOn:'2030-12-03',reference:'OLD',evidenceFileIds:[receipt]}),error('C04_TRACK_REQUIRED'));
 await assert.rejects(controller.startTransfer({admin:unauthorized},id,draft),error('FORBIDDEN'));
 await assert.rejects(begin({...draft,amount:1}),{name:'ZodError'});
 await assert.rejects(begin({...draft,revision:1}),error('REVISION_CONFLICT'));
 await assert.rejects(begin({...draft,requestedAt:'2030-12-04T10:00:00+08:00'}),error('C04_REQUEST_TIME'));
 await assert.rejects(begin({...draft,allocations:[{...draft.allocations[0],amountFen:2500001}]}),error('C04_ALLOCATION'));
 await assert.rejects(begin({...draft,evidenceFileIds:[await file('foreign transfer',otherOwner)]}),error('SETTLEMENT_EVIDENCE_REQUIRED'));
 await assert.rejects(begin({...draft,evidenceFileIds:[checked.lines[0].evidenceFileIds[0]]}),error('SETTLEMENT_EVIDENCE_REQUIRED'));
 const [first,replay]=await Promise.all([begin(draft),begin(draft)]);
 assert.deepEqual(first,replay);assert.equal(first.revision,4);assert.equal((await summary()).inFlightFen,1000000);
 await assert.rejects(begin({...draft,...key(4),transactionId:randomUUID()}),error('C04_IN_FLIGHT'));
 const add=(target:string,body:any)=>controller.observeTransfer(c,id,target,body);
 const check=(target:string,body:any)=>controller.reconcileTransfer(b,id,target,body);
 const t1=first.transferId;
 await assert.rejects(add('missing',q(4,'UNKNOWN',failed)),error('C04_TRANSFER'));
 await assert.rejects(add(t1,{...paid(4),amountFen:300}),error('C04_RECEIPT_AMOUNT'));
 await assert.rejects(add(t1,{...paid(4),evidenceFileIds:[instruction]}),error('C04_RECEIPT_EVIDENCE'));
 const unknown=await add(t1,q(4,'UNKNOWN',await file('unknown')));
 await assert.rejects(check(t1,decision(5,unknown.eventId)),error('C04_UNRESOLVED'));
 const waiting=await add(t1,q(5,'NOT_CREDITED',await file('no credit')));
 assert.equal((await summary()).paidFen,0);assert.equal(waiting.revision,6);
 assert.equal((await ownerSummary()).currentState,'NOT_CREDITED');
 await assert.rejects(begin({...draft,...key(6)}),error('C04_IN_FLIGHT'));
 const failure=await add(t1,q(6,'FAILED',failed));
 assert.equal((await summary()).phase,'IN_REVIEW');
 await assert.rejects(controller.reconcileTransfer(alias,id,t1,decision(7,failure.eventId)),error('SETTLEMENT_SELF_REVIEW'));
 await assert.rejects(controller.reconcileTransfer(a,id,t1,decision(7,failure.eventId)),error('SETTLEMENT_SELF_REVIEW'));
 await assert.rejects(check(t1,decision(7,waiting.eventId)),error('C04_OBSERVATION_CHANGED'));
 await check(t1,decision(7,failure.eventId,'REJECT'));
 assert.equal((await summary()).inFlightFen,1000000);
 await assert.rejects(begin({...draft,...key(8)}),error('C04_IN_FLIGHT'));
 const confirmedFailure=await add(t1,q(8,'FAILED',await file('failure 2')));
 await check(t1,decision(9,confirmedFailure.eventId));
 assert.equal((await summary()).phase,'FAILED');assert.equal(await db.partnerSettlementPayment.count({where:{settlementId:id}}),0);
 await assert.rejects(begin({...draft,...key(10),requestedAt:queriedAt,transactionId:'  TX-１-'+suffix.toUpperCase()+' '}),error('C04_REQUEST_DUPLICATE'));
 await assert.rejects(begin({...draft,...key(10),transactionId:'TX-EXP-'+suffix}),error('C04_REQUEST_TIME'));
 const second={...draft,...key(10),requestedAt:queriedAt,evidenceFileIds:[await file('bank application 2')],transactionId:'TX-2-'+suffix};
 const t2=(await begin(second)).transferId;
 const report=await add(t2,paid(11));
 await assert.rejects(add(t2,paid(12)),error('C04_REVIEW_PENDING'));
 assert.equal((await summary()).phase,'IN_REVIEW');
 const open=await controller.feedback(a,id,{...key(12),source:'OFFLINE',message:'合成异议'});
 await assert.rejects(check(t2,decision(13,report.eventId)),error('SETTLEMENT_DISPUTED'));
 await controller.resolve(a,open.id,{...key(0),resolution:'已核对原件'});
 const approve=decision(13,report.eventId);
 const [partial,repeat]=await Promise.all([check(t2,approve),check(t2,approve)]);
 assert.deepEqual(partial,repeat);assert.equal(partial.revision,14);
 const balance=await summary();assert.equal(balance.phase,'PARTIAL');assert.equal(balance.paidFen,1000000);
 assert.equal(balance.unpaidFen,1500000);assert.equal(balance.inFlightFen,0);
 assert.deepEqual(await ownerSummary(),{phase:'PARTIAL',currentState:'CONFIRMED_PAID',paidFen:1000000,unpaidFen:1500000,inFlightFen:0});
 await assert.rejects(controller.review(b,id,{...key(14),decision:'REJECT',reason:'试图释放已付来源'}),error('C04_HAS_TRANSFERS'));
 const unusedAccount=await db.adminUser.create({data:{username:'readonly-'+suffix,name:'合成只读',staffPersonId:randomUUID(),role:'OPERATIONS',
  passwordHash:'synthetic-not-used',partnerCapabilities:[...partnerCapabilities].filter(cap=>cap==='partner.settlements.read')}});
 const masked=await controller.detail({admin:{id:unusedAccount.id,role:unusedAccount.role,authVersion:unusedAccount.authVersion}},id);
 assert.equal(masked.payments.length,0);assert.equal(masked.c04.transfers,undefined);
 assert.ok(!JSON.stringify(masked).includes(suffix));assert.equal(masked.c04.balance.paidFen,1000000);
 const third={...second,...key(14),transactionId:'TX-3-'+suffix,evidenceFileIds:[await file('bank application 3')],
  allocations:[{...draft.allocations[0],amountFen:1500000}]};
 await assert.rejects(begin({...third,allocations:[{...third.allocations[0],amountFen:1500001}]}),error('C04_ALLOCATION'));
 const t3=(await begin(third)).transferId;
 const last={...paid(15,await file('receipt #2')),amountFen:1500000};
 await assert.rejects(add(t3,last),error('C04_RECEIPT_DUPLICATE'));
 const newReceipt={...last,receipt:'BANK-2-'+suffix};
 await assert.rejects(add(t3,{...newReceipt,evidenceFileIds:[await file('receipt #1')]}),error('C04_RECEIPT_DUPLICATE'));
 const lastEvent=await add(t3,newReceipt);
 await assert.rejects(db.partnerStatementTransferEvent.update({where:{id:lastEvent.eventId},data:{kind:'FAILED'}}));
 await check(t3,decision(16,lastEvent.eventId));
 const done=await controller.detail(b,id);
 assert.equal(done.status,'PAID');assert.equal(done.c04.balance.unpaidFen,0);assert.equal(done.c04.balance.paidFen,2500000);
 assert.equal(done.payments.length,2);assert.equal(done.c04.transfers.length,3);
 assert.equal((await ownerSummary()).unpaidFen,0);
 await db.partnerPortalAccess.update({where:{id:grant.id},data:{accessVersion:{increment:1}}});
 await assert.rejects(portal.settlements(viewer,ownerId),error('PARTNER_ACCESS_DENIED'));
 assert.deepEqual(done.c04.transfers[0].events.map((e:any)=>e.kind),['UNKNOWN','NOT_CREDITED','FAILED','RETURNED','FAILED','CONFIRMED_FAILED']);
 await assert.rejects(begin({...third,...key(17)}),error('SETTLEMENT_PAYMENT_STATE'));
 await assert.rejects(db.partnerSettlementPayment.update({where:{id:done.payments[0].id},data:{amount:1}}));
 // A legacy manual entry must not be used to count the same bank receipt again.
 const manual=await controller.create(a,{...key(0),ownerId,periodStart:'2030-11-01',periodEnd:'2030-12-01',
  accountVersionId:checked.accountVersionId,payableAmount:1000000,explanation:'单独合成费用',
  lines:[{category:'FEE',sourceShareAmount:0,payableAmount:1000000,explanation:'单独合成费用',
   evidenceFileIds:[(await upload('manual settlement','SETTLEMENT')).id]}]});
 await controller.submit(a,manual.id,key(0));await controller.review(b,manual.id,{...key(1),decision:'APPROVE',reason:'合成原件已核'});
 const direct={...key(2),amount:1000000,paidOn:'2030-12-03',reference:'  BANK-１-'+suffix.toUpperCase(),
  evidenceFileIds:[await file('other legacy receipt')]};
 await assert.rejects(controller.record(a,manual.id,direct),error('C04_RECEIPT_DUPLICATE'));
 await assert.rejects(controller.record(a,manual.id,{...direct,reference:randomUUID(),evidenceFileIds:[receipt]}),error('C04_RECEIPT_DUPLICATE'));
 const recorded=await controller.record(a,manual.id,{...direct,reference:'Old-２-'+suffix});
 assert.equal(recorded.status,'RECORDED');
 await controller.reconcile(b,manual.id,{...key(3),decision:'APPROVE',reason:'合成独立核对'});
 const previous=await controller.detail(b,manual.id);
 assert.equal(previous.status,'PAID');assert.equal(previous.c04,undefined);
 await assert.rejects(db.serial(tx=>rejectLegacyReceipt(tx,' OLD-2- '+suffix,[])),error('C04_RECEIPT_DUPLICATE'));
 const saved=await db.storedFile.findUniqueOrThrow({where:{id:direct.evidenceFileIds[0]}});
 await assert.rejects(db.serial(tx=>rejectLegacyReceipt(tx,randomUUID(),[saved.sha256])),error('C04_RECEIPT_DUPLICATE'));
 await assert.rejects(db.partnerStatementTransfer.update({where:{id:t3},data:{amount:1}}));
}
