import test from 'node:test';
import {hash} from '../src/common/data';
import {usageRules} from '../src/usage/policy';
import assert from 'node:assert/strict';
import {productDraftInput,draftCommandInput} from '../src/products/types';
import {productDraftData} from '../src/products/configuration';
import {versionSnapshot,assertProductQuote} from '../src/products/snapshot';
import {buildMainCarSnapshot,assertMainCarSnapshot,freezeMonthlyApplication} from '../src/luxury-maincar/policy';
import {assertAgreedFeeComponents} from '../src/electronic-documents/initial-terms';
import {assertMainCarPrice} from '../src/luxury-maincar/contracts';
import {submitInput} from '../src/luxury-maincar/types';
import {canonicalHash} from '../src/customers/types';
import {initialSubscriptionBills} from '../src/applications/applications';
import {customerOfferSnapshot} from '../src/luxury-maincar/views';
import {mainCarDocumentTerms} from '../src/luxury-maincar/electronic-source';
const rates={3:4499900,6:4199900,12:3999900};
const draft={termMonthlyFees:rates,businessKind:'LUXURY_MAINCAR',configurationVersion:3,name:'分段主驾',months:3,minimumTermMonths:3,monthlyFeeAmount:4499900,mileagePerMonthKm:2200,excessMileagePriceAmount:1500,energyDescription:'能源自付',conditions:'本单上海使用',vehicleIds:['v'],modelDefinitionIds:['m'],items:[{kind:'BASE_SUBSCRIPTION'}]};
const models=[{id:'m',brand:'合成',name:'GT',modelYear:2024}];
const offer={id:'o1',offerId:'o',version:1,title:'GT',description:'分段主驾',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'无重大损伤',vehicleIds:['v'],productVersionId:'p',policyDraft:{monthlyPolicyDocumentId:'mileage',scenePolicyDocumentId:'scene',specialRestrictions:'上海',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
const docs=[{id:'mileage',type:'usage-policy-luxury-maincar-monthly-v1'},{id:'scene',type:'luxury-scene-policy-v1'}].map(d=>({...d,version:1,content:'已核定正文',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
function product(){const parsed=productDraftInput.parse(draft);return versionSnapshot({...productDraftData(parsed),id:'p',productId:'product',version:1,items:draft.items});}

const base=buildMainCarSnapshot(offer,product(),docs,models);
test('monthly contract includes the locked rate and timing override without charging the entire period in advance',()=>{
 const s=freezeMonthlyApplication(base,6,base.snapshotHash),content='synthetic fixture';
 const plan={mainCarSnapshot:s,months:6,startDate:'2027-01-08',commercialTerms:{},productSnapshot:{benefits:[]},
  usagePolicy:{...usageRules,documentId:'synthetic-mileage',documentVersion:1,content,hash:hash(content)},
  mainCarContractSource:{vehicle:{vin:'SYN00000000000001'},sceneContent:'场景规则',monthlyTermsText:s.monthlyTermsText}};
 const text=mainCarDocumentTerms(plan).sections.flatMap(v=>v.rows.map(r=>r.value)).join(' ');
 for(const part of ['41999.00','83998.00','180 天','首次实际交车','最低付费承诺','实际收回车辆','不重新计收','自动作废'])assert.ok(text.includes(part),part);
 assert.doesNotMatch(text,/本段月租须交付前付清|合同生效起12个月/);
});
const input={revision:0,idempotencyKey:'request-prepaid-monthly',offerVersionId:'o1',requestedStartDate:'2027-01-08',consents:[{documentId:'application',version:1}],billingPolicy:'MAINCAR_30D_PREPAID_V1',subscriptionMonths:6,offerSnapshotHash:base.snapshotHash};
test('monthly application distinguishes a total term from a prepaid stint and pins the source',()=>{
 assert.ok(submitInput.safeParse(input).success);
 for(const patch of [{requestedMonths:1},{billingPolicy:undefined},{subscriptionMonths:4},{subscriptionMonths:undefined},{offerSnapshotHash:'bad'},{monthlyFeeAmount:1}]){
   assert.equal(submitInput.safeParse({...input,...patch}).success,false);
 }
 assert.throws(()=>freezeMonthlyApplication(base,6,'b'.repeat(64)));
 assert.throws(()=>freezeMonthlyApplication(base,1,base.snapshotHash));
});
test('three positive descending rates roundtrip. Reject a mismatched base, dropped tier, duplicate fee or submitted price',()=>{
 assert.deepEqual(product().termMonthlyFees,rates);
 assert.deepEqual(base.termMonthlyFees,rates);
 for(const fees of [{...rates,3:4499901},{...rates,6:rates[3]},{...rates,12:0},{...rates,12:999.9},{...rates,6:rates[12]-1},{...rates,4:100},{3:100}]){
  assert.equal(productDraftInput.safeParse({...draft,termMonthlyFees:fees}).success,false);
  assert.equal(draftCommandInput.safeParse({...draft,termMonthlyFees:fees,revision:0,idempotencyKey:'reject-monthly-rates'}).success,false);
 }
 const {termMonthlyFees,...old}=product();
 const historical=buildMainCarSnapshot(offer,old,docs,models);
 assert.equal(assertMainCarSnapshot(historical).monthlyFeeAmount,draft.monthlyFeeAmount);
 assert.throws(()=>freezeMonthlyApplication(historical,6,historical.snapshotHash));
});
test('electronic fee check binds the posted term to the frozen application and product, while legacy pricing stays intact',()=>{
 for(const months of [3,6,12] as const){
  const snapshot=freezeMonthlyApplication(base,months,base.snapshotHash);
  const quote={months,monthlyFeeAmount:rates[months],mileagePerMonthKm:2200,excessMileagePriceAmount:1500};
  assert.equal(assertAgreedFeeComponents(product(),quote,snapshot),undefined);
  assert.throws(()=>assertAgreedFeeComponents(product(),{...quote,monthlyFeeAmount:rates[months]+1},snapshot));
  assert.throws(()=>assertAgreedFeeComponents(product(),{...quote,agreedFeeComponents:{}},snapshot));
  assert.throws(()=>assertAgreedFeeComponents(product(),quote,freezeMonthlyApplication(base,months===6?12:6,base.snapshotHash)));
  assert.throws(()=>assertAgreedFeeComponents(product(),{...quote,mainCarSnapshot:snapshot}));
  assert.throws(()=>assertAgreedFeeComponents({...product(),productVersionId:'changed'},quote,snapshot));
 }
 const {termMonthlyFees,...old}=product();
 assert.equal(assertAgreedFeeComponents(old,{monthlyFeeAmount:rates[3]}),undefined);
 assert.throws(()=>assertAgreedFeeComponents(old,{monthlyFeeAmount:rates[6]}));
 const ev={monthlyFeeAmount:5000,baseFeeAmount:4000,mileageMonthlyFeeAmount:1000};
 assert.deepEqual(assertAgreedFeeComponents(ev,{monthlyFeeAmount:5000}),{baseFeeAmount:4000,mileageMonthlyFeeAmount:1000});
});
test('3, 6 and 12 month quotes use the selected monthly fee, deposit and minimum commitment',()=>{
 for(const months of [3,6,12] as const){
  const s=freezeMonthlyApplication(base,months,base.snapshotHash);
  assert.equal(assertMainCarSnapshot(s).months,months);
  const dto=customerOfferSnapshot(s);
  assert.equal(dto.firstMonthRentFen,rates[months]);assert.equal(dto.depositAmount,2*rates[months]);
  assert.equal(dto.minimumSegmentMonths,0);
  assert.equal(dto.baseOfferSnapshotHash,base.snapshotHash);
  const final={...product(),months,monthlyFeeAmount:rates[months],benefits:[],mainCarSnapshot:s,contractMode:'ELECTRONIC',firstDueDate:'2027-01-08'};
  assertProductQuote(product(),final,s);assert.throws(()=>assertProductQuote(product(),{...final,monthlyFeeAmount:10},s));assertMainCarPrice(s,final);
  assert.throws(()=>assertMainCarPrice(s,{...final,months:1}));
  assert.throws(()=>assertProductQuote(product(),{...final,months:1},s));
  const bills=initialSubscriptionBills(final);
  assert.equal(bills.length,1);assert.equal(bills[0].amount,rates[months]);
  assert.equal(bills[0].sequence,1);assert.equal(bills[0].dueDate,'2027-01-08');
  for(const patch of [{firstMonthRentFen:10},{monthlyFeeAmount:10,firstMonthRentFen:10,depositAmount:20},{depositAmount:1},{minimumSegmentMonths:1},{months:7},{baseOfferSnapshotHash:'c'.repeat(64)},{billingPolicy:'X'},{monthlyTermsText:'no'}]){
   const {snapshotHash,...data}={...s,...patch};assert.throws(()=>assertMainCarSnapshot({...data,snapshotHash:canonicalHash(data)}));
  }
 }
 assert.equal(initialSubscriptionBills({months:3,monthlyFeeAmount:10000,mainCarSnapshot:base,contractMode:'ELECTRONIC',firstDueDate:'2027-01-08'}).length,3);
 assert.equal(base.minimumSegmentMonths,1);assert.equal(base.months,3);
});
