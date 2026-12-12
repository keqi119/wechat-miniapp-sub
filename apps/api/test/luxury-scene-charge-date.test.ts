import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteScenario} from '../src/luxury-scenarios/pricing';
import {collectionBillFact} from '../src/collections/facts';
import {currentCompensationTargets} from '../src/billing/credits';

// Exercise the three bill.create commands with deterministic accepted sources, without a provider or database.
for(const [time,day] of [['2027-01-01T15:59:59Z','2027-01-01'],['2027-01-01T16:30:00Z','2027-01-02']]){
 test('three scene bill writers and their finance readers at '+time,async()=>{
  const saved=new Map<string,NodeModule|undefined>();
  function stub(module:string,exports:any){
   const p=require.resolve('../src/'+module);saved.set(p,require.cache[p]);
   require.cache[p]={...require.cache[p],id:p,loaded:true,exports} as NodeModule;
  }
  function writer(module:string){
   const p=require.resolve('../src/luxury-scenarios/'+module);
   if(!saved.has(p))saved.set(p,require.cache[p]);delete require.cache[p];return require(p);
  }
  const noop=async()=>{},scope={customerId:'c',orderId:'o'},order={id:'o',customerId:'c'};
  const instant=new Date(time),end=new Date(+instant+3*86400000),sourceHash='a'.repeat(64);
  const pricing={reason:'CUSTOMER_SCENE' as const,startAt:+instant,endAt:+end,serviceEndAt:+end,termsSourceId:'t',mainMonthlyFen:100000,sceneMonthlyFen:200000,region:'INSIDE_OUTER_RING' as const,distanceMeters:0,distanceEvidenceId:'e',days:3};
  const s={...pricing,startAt:instant.toISOString(),endAt:end.toISOString(),price:quoteScenario(pricing),evidence:{id:'e'}};
  const line={key:'late',kind:'LATE_SURCHARGE',amount:123};
  const row={...scope,id:'r',caseId:'case',revision:1,sourceHash,createdBy:'maker',reviewedAt:instant,reviewedBy:'reviewer',confirmedAt:instant,customerRespondedAt:instant,status:'CUSTOMER_CONFIRMED',calculationJson:{lines:[line]}};
  const bills:any[]=[],tx={bill:{create:async({data}:any)=>{const bill={id:data.type,...data};bills.push(bill);return bill;},aggregate:async()=>({_max:{sequence:0}}),findUnique:async()=>null,findMany:async()=>[]},
   order:{findUniqueOrThrow:async()=>order},orderChange:{findFirstOrThrow:async()=>({...scope,id:'out'})},luxurySettlement:{findUnique:async()=>row,findUniqueOrThrow:async()=>row,update:async()=>row},
   luxurySettlementLine:{create:async()=>({...line,id:'line'}),update:noop},usagePeriod:{findMany:async()=>[]},auditLog:{create:noop}};
  try{
   stub('luxury-scenarios/source',{requireScenarioLegSource:async()=>({booking:{reason:'CUSTOMER_SCENE'},s,q:{id:'q'}})});
   stub('luxury-scenarios/amendment-proof',{requireSignedSceneAmendment:async()=>({order,q:{id:'extension'},s:{luxuryFulfillmentAmendment:{kind:'RETURN_EXTENSION'},extensionCharge:{fromAt:s.startAt,amountFen:123}}})});
   stub('auth/staff-session',{requireCurrentStaff:noop});stub('billing/refund-execution',{refundStaff:noop});stub('partners/capabilities',{assertIndependentStaffReview:noop});
   stub('luxury-scenarios/exception-service',{requireCurrentSettlementSource:noop});stub('luxury-scenarios/exception-facts',{confirmedSource:async()=>({s})});
   stub('luxury-scenarios/exception-views',{lockCase:async()=>({order,booking:scope}),settlementDto:(r:any)=>r});
   stub('offline-documents/command',{archiveCommand:async(...args:any[])=>args.at(-1)()});
   stub('luxury-scenarios/settlement-amounts-backend',{settlementJournal:async()=>({prior:new Map(),reversals:[],keyFor:()=>line.key,executable:[line],deferredLineKeys:[]}),readSettlementRecovery:async()=>({totalAmountFen:0})});
   const extension=writer('finance-extension');
   await writer('finance').ensureScenarioChargeBills(tx,'booking');
   await extension.ensureSignedExtensionCharge(tx,'extension');
   await writer('settlement').executeLuxurySettlement(tx,{id:'reviewer'},row.id,{revision:1,sourceHash,idempotencyKey:'test-date'});
   assert.deepEqual(bills.map(b=>[b.type,b.dueDate.toISOString()]),['LUXURY_SCENE','LUXURY_EXTENSION','LUXURY_SETTLEMENT'].map(t=>[t,day+'T00:00:00.000Z']));
   for(const b of bills){
    const pending={...b,status:'PENDING',paidAmount:0,payments:[],adjustments:[],credits:[]};
    assert.equal(collectionBillFact(pending,order,day).confirmedOverdueAmount,0);
    assert.equal(collectionBillFact(pending,order,new Date(Date.parse(day)+86400000).toISOString().slice(0,10)).confirmedOverdueAmount,b.amount);
   }
   const reader={usagePeriod:tx.usagePeriod,bill:{findMany:async({where}:any)=>bills.filter(b=>where.OR[1].type.in.includes(b.type)&&b.dueDate<=where.OR[1].dueDate.lte)}};
   const midnight=Date.parse(day+'T00:00:00+08:00');
   assert.deepEqual(await currentCompensationTargets(reader,'o','c',midnight-1),[]);
   assert.deepEqual(await currentCompensationTargets(reader,'o','c',midnight),bills.map(b=>b.id));
  }finally{for(const [p,cached] of saved)if(cached)require.cache[p]=cached;else delete require.cache[p];}
 });
}
