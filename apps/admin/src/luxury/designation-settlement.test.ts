import {test} from 'node:test';
import assert from 'node:assert/strict';
import {usageProposal,assessment,blankCost,fen,verifySettlement,type Statement} from './designation-settlement-model.ts';

const row={paymentId:'pay',billId:'bill',revision:1,stage:'REQUESTED',unapplied:false,amountFen:379700,authorizedFen:0,refundedFen:0,pendingFen:0,
 lines:[{key:'rent',label:'租金',amountFen:299700},{key:'service',label:'服务费',amountFen:80000}],obligations:[],events:[{revision:1,kind:'REQUEST'}]} as unknown as Statement;
test('B07 converts yuan without floating point rounding or manufactured fees',()=>{
 assert.equal(fen('19.7'),1970);assert.equal(fen('0.01'),1);assert.equal(fen('21474836.47'),2147483647);
 for(const invalid of ['-1','.1','10.002','2e3','+1','21474836.48',''])assert.throws(()=>fen(invalid));
 const form={cause:'CUSTOMER' as const,reason:'客户临时取消，尚未交付',basisId:'basis',costs:[],confirmed:true};
 assert.equal(assessment(row,form).refund,379700);
 const c={...blankCost('rent'),actual:'88.10',saved:'8.1',returned:'2',disputed:'20',detail:'已发生拖运',evidenceId:'receipt'};
 const input={...form,costs:[c]};
 assert.equal(assessment(row,input).refund,371900);
 assert.equal(assessment(row,input).body.costs[0].disputedFen,2000);
 for(const changes of [{reason:''},{cause:'SUPPLIER' as const},{confirmed:false},{costs:[c,c]},{costs:[{...c,disputed:'79'}]},
  {costs:[{...c,line:'transport'}]},{costs:[{...c,evidenceId:''}]}])assert.throws(()=>assessment(row,{...input,...changes}));
});
test('verified B08 pairs replace cancellation and the operator cannot change real times or charge days',()=>{
 const performance={handoverHash:'1'.repeat(64),deliveryId:'start',returnId:'back',deliveredAt:'2027-02-01T00:00:00Z',
  returnedAt:'2027-02-03T00:00:00Z',days:3,reservedDays:3,rentFen:299700,serviceFen:80000,transportCapFen:0,early:true};
 const input={...row,startsAt:performance.deliveredAt,endsAt:'2027-02-04T00:00:00Z',performance,transferStarted:true,stage:'BOOKED' as const,revision:0,events:[]};
 const f={cause:'CUSTOMER_EARLY' as const,reason:'自愿提前还车',confirmed:true,rent:'',service:'',transport:'0',transportId:'',adjustmentId:''};
 const a=usageProposal(verifySettlement(input),f);
 assert.equal(a.refund,0);assert.equal(a.body.handoverHash,performance.handoverHash);
 for(const forbidden of ['days','actualStartAt','actualReturnAt','adjustedRentFen','noDelivery'])assert.ok(!(forbidden in a.body));
 assert.throws(()=>assessment(input,{cause:'CUSTOMER',reason:'取消',basisId:'basis',costs:[],confirmed:true}));
 assert.throws(()=>usageProposal(input,{...f,transport:'0.01',transportId:'bill'}));
 assert.throws(()=>usageProposal(input,{...f,cause:'ORDINARY'}));
 const adjust={...f,cause:'LEGAL_ADJUSTMENT' as const,rent:'12.10',service:'0',adjustmentId:'bill'};
 assert.equal(usageProposal(input,adjust).refund,378490);
 assert.throws(()=>usageProposal(input,{...adjust,adjustmentId:''}));
 assert.throws(()=>verifySettlement({...input,performance:{...performance,days:4}}));
 assert.throws(()=>verifySettlement({...input,performance:{...performance,deliveredAt:performance.returnedAt}}));
});
test('one settled receipt cannot authorize another or present an approval as received cash',()=>{
 assert.equal(verifySettlement(row,'pay').paymentId,'pay');
 for(const bad of [{paymentId:'other'},{revision:0},{refundedFen:1},{amountFen:379701},{pendingFen:-1},{stage:'PAID'},{authorizedFen:80000}])
  assert.throws(()=>verifySettlement({...row,...bad} as Statement,'pay'));
});
