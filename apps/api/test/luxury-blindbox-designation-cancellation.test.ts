import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cancellationInput,measureCancellation,reviewInput,customerRequest,canReplaceAssessment} from '../src/luxury-blindbox/designation-cancellation-policy';

const item={line:'service',kind:'PREPARATION',incurredFen:14000,avoidedFen:500,returnedFen:800,disputedFen:2700,
 evidenceId:'receipt-01',detail:'车辆整备',unavoidable:true};
const base={reason:'客户本人提出取消，已核对未交付',noDelivery:true,shareEvidence:true,revision:0,
 cause:'CUSTOMER',costs:[item],idempotencyKey:'cancel-1234',basisId:'signed-basis'};
const price=[{key:'rent',amountFen:299700},{key:'service',amountFen:80000}];
const calculate=(x:unknown)=>measureCancellation(cancellationInput.parse(x),price,379700);
test('B07 returns every unused fen before delivery and holds only documented, unavoidable net costs',()=>{
 const x=calculate(base);
 assert.equal(x.refundFen,367000);assert.equal(x.disputedFen,2700);assert.equal(x.costFen,12700);
 assert.equal(x.lines[0].refundFen,299700);assert.equal(x.lines[1].refundFen,67300);
 for(const cause of ['CUSTOMER','SUPPLIER','UNAPPLIED']){
  assert.equal(calculate({...base,cause,costs:[]}).refundFen,379700);
  if(cause!=='CUSTOMER')assert.throws(()=>calculate({...base,cause}));
 }
});
test('no fixed charges, duplicates, absent evidence, negative, fractional, unsupported or oversized costs',()=>{
 for(const change of [{line:'transport'},{kind:'MINIMUM_RENT'},{kind:'SERVICE_FEE'},{unavoidable:false},{incurredFen:500},
  {incurredFen:123456},{avoidedFen:-1},{returnedFen:0.01},{evidenceId:''},{disputedFen:12701},{detail:' '}]){
  assert.throws(()=>calculate({...base,costs:[{...item,...change}]}));
 }
 for(const change of [{amountFen:1},{noDelivery:false},{basisId:''},{costs:[item,item]},{cause:'REFUSED'}])
  assert.throws(()=>calculate({...base,...change}));
 assert.throws(()=>measureCancellation(cancellationInput.parse(base),price,379701));
});
test('customer opinion, staff no-delivery proof and independent financial review stay separate',()=>{
 const req={idempotencyKey:'issue-case-123',note:'出行计划有变',revision:1};
 assert.ok(customerRequest.safeParse(req).success);
 for(const c of [{decision:'APPROVE'},{cause:'SUPPLIER'},{costs:[]},{refundFen:999},{note:' '}])
  assert.equal(customerRequest.safeParse({...req,...c}).success,false);
 assert.equal(reviewInput.safeParse({decision:'APPROVE',...req}).success,false);
 assert.ok(reviewInput.safeParse({decision:'APPROVE',...req,sourceHash:'a'.repeat(64)}).success);
});
test('later evidence can release reserved funds, never debit a past refund or move a debt between lines',()=>{
 const old=calculate(base),reduced=calculate({...base,costs:[{...item,returnedFen:3500,disputedFen:0}]});
 assert.ok(canReplaceAssessment(old,reduced));assert.equal(canReplaceAssessment(reduced,old),false);
 assert.equal(canReplaceAssessment(old,calculate({...base,costs:[{...item,line:'rent'}]})),false);
 assert.ok(canReplaceAssessment(old,calculate({...base,costs:[]})));
 assert.equal(canReplaceAssessment(old,old),false);
});
