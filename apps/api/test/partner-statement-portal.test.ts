import assert from 'node:assert/strict';
import {test} from 'node:test';
import {partnerStatementLine} from '../src/partners/statement-portal-line';

const owner='lessor-a',id='id',secret='internal-only-must-never-leak';
const agreement={ownerId:owner,agreementVersionId:'v1',number:'C03-2026',version:'01',statementDay:5,plateNumber:'沪·示例01',
 vehicleId:'car',partnerRateBps:7800,signedSha256:secret,vin:secret,paymentTerms:secret};
const from='2026-11-03T02:00:00.000Z',to='2026-11-13T02:00:00.000Z';
const interval={from,to,durationMs:864000000,agreementVersionId:'v1',vehicleId:'car',ownerId:owner,assignmentId:secret,
 partnerRateBps:7800,mode:'REVENUE_SHARE',basisFen:1000000,partnerFen:780000,platformFen:220000};
const base={id,ownerId:owner,orderId:secret,customerId:secret,category:'REVENUE',sourceType:'C03_BASE',
 payableAmount:780000,sourceShareAmount:1000000,ruleSnapshot:secret,explanation:secret};
const snapshot={orderId:secret,payments:[{paymentId:secret}],handover:{id:secret},postedMonth:'2026-11',agreement,
 month:{month:1,lines:[interval],basisFen:1000000,partnerFen:780000,state:'READY',grossFen:3000000,customerId:secret}};
const project=(preview:any,b=base,adjustment?:unknown,balance?:any)=>partnerStatementLine(owner,{...b,
 sourceSnapshot:{preview,evidence:[{sha256:secret}],parties:{platformName:secret},adjustment}} as any,balance);
const privateCheck=(x:unknown)=>assert.doesNotMatch(JSON.stringify(x),/internal-only|paymentId|orderId|customerId|accountNumber|archiveId|digest|sourceSnapshot|sourceHash|evidence|assignmentId|platformFen|vin|grossFen|paymentTerms/);
const additional={...snapshot,kind:'DESIGNATION',additional:{basisFen:299700,partnerFen:233766,platformFen:65934,minutes:null,
 intervals:[{from,to,assignmentId:secret}],cashFen:854300,serviceFen:80000,transportFen:75000,sourceHash:secret}};
const extra={...base,sourceType:'C03_ADDITIONAL',payableAmount:233766,sourceShareAmount:299700};

test('场景补差和签约延期只列当前合作商约定、交接、补差与应分，不返回付款、运输及客户明细',()=>{
 const actual={from,to},scheduled={from,to},row={...base,sourceType:'C03_SCENE',sourceShareAmount:600000,payableAmount:468000};
 const scene={kind:'SCENE',days:10,chargedDays:3,dailyUpgradeFen:200000,basisFen:600000,reductionFen:1400000,
  partnerFen:468000,platformFen:132000,serviceFen:80000,transportFen:100000,billId:secret,quoteId:secret,sourceHash:secret};
 const p={...snapshot,scene,scheduled,actual:{from,to:'2026-11-04T14:00:00.000Z'},archiveId:secret,decision:{settlementId:secret},obligations:[secret]};
 const result=project(p,row);privateCheck(result);
 assert.doesNotMatch(JSON.stringify(result),/transportFen|serviceFen|billId|quoteId|decision|obligations/);
 assert.equal(result.summary.kind,'SCENE');
 assert.deepEqual((result.summary as any).periods,[p.actual]);
 assert.equal((result.summary as any).chargedDays,3);assert.equal((result.summary as any).reductionFen,1400000);
 const other={...p,actual,scene:{...scene,kind:'EXTENSION',chargedDays:10,basisFen:2000000,reductionFen:0,
  partnerFen:1560000,platformFen:440000,serviceFen:0,transportFen:0}};
 const ext=project(other,{...row,payableAmount:1560000,sourceShareAmount:2000000});privateCheck(ext);
 assert.equal(ext.summary.kind,'EXTENSION');
 for(const patch of [{chargedDays:4},{basisFen:599999},{kind:'OTHER'},{partnerFen:12345},{days:8},{reductionFen:0}]){
  assert.throws(()=>project({...p,scene:{...scene,...patch}},row));
 }
 assert.throws(()=>project({...p,agreement:{...agreement,partnerRateBps:7600}},row));
 assert.throws(()=>project({...p,actual:{from:to,to:from}},row));
});

test('合作商明细只列本车履约和应付，逐行金额不带原支付、证据或其他车辆',()=>{
 const x=project(snapshot,base,undefined,{lineId:id,totalFen:780000,paidFen:500000,unpaidFen:180000,
  offsetFen:100000,pendingOffsetFen:0,dueOn:'2026-12-05',dueBasis:secret});
 privateCheck(x);assert.equal(x.summary.kind,'BASE');assert.equal(x.summary.serviceMonth,1);
 assert.equal(x.summary.rateBps,7800);assert.equal(x.summary.basisFen,1000000);
 assert.deepEqual(x.summary.periods,[{from,to,basisFen:1000000,partnerFen:780000}]);
 assert.deepEqual(x.summary.balance,{paidFen:500000,offsetFen:100000,unpaidFen:180000,dueOn:'2026-12-05'});
 assert.equal(x.payableAmount,780000);assert.equal(x.explanation,'沪·示例01 · 基础月租');
});
test('指定和留用仅展示对应租金、原费率和已核实区间，调减与原收入分开',()=>{
 const x=project(additional,extra);privateCheck(x);assert.equal(x.summary.kind,'DESIGNATION');
 assert.equal(x.summary.basisFen,299700);assert.deepEqual(x.summary.periods,[{from,to}]);
 const r=project({...additional,kind:'RETENTION',additional:{...additional.additional,minutes:120,
  basisFen:8325,partnerFen:6494,intervals:[{from,to:'2026-11-03T04:00:00.000Z'}]}},{...extra,payableAmount:6494,sourceShareAmount:8325});
 privateCheck(r);assert.equal(r.summary.kind,'RETENTION');assert.equal(r.summary.minutes,120);
 const c=project(additional,{...extra,category:'ADJUSTMENT',sourceType:'C03_ADJUSTMENT',payableAmount:-77922,sourceShareAmount:-99900},
  {kind:'C03_DESIGNATION_V1',sequence:1,originalDocumentNumber:secret,previousFen:311688,updatedFen:233766,deltaFen:-77922,
   previousBasisFen:399600,updatedBasisFen:299700,basisDeltaFen:-99900,originalLineId:secret});
 privateCheck(c);assert.equal(c.summary.kind,'DESIGNATION_ADJUSTMENT');assert.equal(c.summary.previousFen,311688);
 assert.equal(c.summary.updatedFen,233766);assert.equal(c.payableAmount,-77922);
});
test('保底可供空置和待核金额分别列示，调减不覆盖上次应付',()=>{
 const calculation={completeMonth:true,month:'2026-11',monthlyAmountFen:3000000,daysInMonth:30,payableMs:25*86400000,
  suspendedMs:4*86400000,reviewMs:86400000,vacantMs:5*86400000,payableFen:2500000,reviewCeilingFen:100000,slices:[secret]};
 const fixed={...base,category:'FIXED_RENT',sourceType:'C02_FIXED',payableAmount:2500000,sourceShareAmount:0};
 const x=project({agreement,calculation},fixed);privateCheck(x);assert.equal(x.summary.kind,'FIXED');
 assert.equal(x.summary.vacantMs,5*86400000);assert.equal(x.summary.reviewCeilingFen,100000);
 const y=project({agreement,calculation},{...fixed,category:'ADJUSTMENT',payableAmount:-20000},
  {kind:'C02_ADJUSTMENT_V1',previousFen:2520000,updatedFen:2500000,deltaFen:-20000,sequence:2,reason:secret});
 privateCheck(y);assert.equal(y.summary.kind,'FIXED_ADJUSTMENT');assert.equal(y.summary.sequence,2);
});
test('本方核对拒绝跨合作商、跨车、错误费率及不相符的金额',()=>{
 for(const patch of [{ownerId:'other'},{agreementVersionId:'v2'},{vehicleId:'other'},{partnerRateBps:9000},
  {basisFen:1000001},{partnerFen:800000},{durationMs:1},{to:from}]){
  assert.throws(()=>project({...snapshot,month:{...snapshot.month,lines:[{...interval,...patch}]}}));
 }
 assert.throws(()=>project({...snapshot,agreement:{...agreement,ownerId:'other'}}));
 assert.throws(()=>project(snapshot,{...base,ownerId:'other'}));
 assert.throws(()=>project(snapshot,{...base,payableAmount:1}));
 assert.throws(()=>project(snapshot,base,undefined,{lineId:'other',paidFen:1,unpaidFen:0}));
 assert.throws(()=>project(additional,{...extra,sourceType:'C03_ADJUSTMENT'}));
 assert.throws(()=>project({...additional,kind:'UNKNOWN'},extra));
});

import {PartnerFinanceWorkspaceController} from '../src/partners/settlement-controller';
function harness(){
 const session={id:'s',mode:'PARTNER_READONLY',mobileHash:'h',expiresAt:new Date(Date.now()+60000),
  scopeSnapshot:[{accessId:'grant',ownerId:owner,accessVersion:1}]};
 const row={id:'s1',ownerId:owner,status:'APPROVED',payableAmount:780000,accountSnapshot:{
  accountName:'名称',bankName:'名称',accountNumber:'00000000001234',internalNote:secret},reviewedBy:'b',reviewedAt:new Date()};
 const grant={id:'grant',ownerId:owner,accessVersion:1,status:'ENABLED',reviewedBy:'b',reviewedAt:new Date()};
 const line:any={...base,sourceType:'PAYMENT',orderId:'historic-id',explanation:'原明细',sourceSnapshot:{preview:snapshot}};
 let queries=0;
 const tx:any={partnerPortalSession:{findUnique:async()=>session},partnerPortalAccess:{findMany:async()=>[grant]},
  partnerSettlement:{findUnique:async()=>{queries++;return row;}},
  partnerSettlementLine:{findMany:async()=>[line]},partnerStatementConfirmation:{findMany:async()=>[],findUnique:async()=>null},
  partnerSettlementFeedback:{findMany:async()=>[]}};
 const c=new PartnerFinanceWorkspaceController({serial:(f:any)=>f(tx)} as any);
 return {session,row,line,grant,reads:()=>queries,read:(target=owner)=>c.settlement({partnerPortalSession:session},target,row.id)};
}
const reason=(code:string)=>(e:any)=>e?.getResponse?.().error?.code===code;
test('只读会话须逐次核对合作商和授权版本，其他合作商、未复核单、无确认原件均不可见',async()=>{
 const h=harness();
 await assert.rejects(h.read('someone-else'),reason('PARTNER_ACCESS_DENIED'));assert.equal(h.reads(),0);
 h.grant.accessVersion++;await assert.rejects(h.read(),reason('PARTNER_ACCESS_DENIED'));assert.equal(h.reads(),0);
 h.grant.accessVersion--;h.row.status='SUBMITTED';await assert.rejects(h.read(),reason('NOT_FOUND'));
 h.row.status='APPROVED';h.row.ownerId='elsewhere';await assert.rejects(h.read(),reason('NOT_FOUND'));
 h.row.ownerId=owner;h.line.sourceType='C03_BASE';await assert.rejects(h.read(),reason('C04_BILATERAL_REQUIRED'));
 h.session.expiresAt=new Date(0);await assert.rejects(h.read(),reason('SESSION_EXPIRED'));
});
test('旧单保留原明细和已脱敏的收款信息，不回传内部账户字段或原始快照',async()=>{
 const h=harness(),v=await h.read();
 assert.deepEqual(v.lines,[{id,orderId:'historic-id',category:'REVENUE',explanation:'原明细',payableAmount:780000}]);
 assert.deepEqual(v.account,{accountName:'名称',bankName:'名称',accountNumber:'**********1234'});
 assert.doesNotMatch(JSON.stringify(v),/internal-only|sourceSnapshot|0000000000/);
});
