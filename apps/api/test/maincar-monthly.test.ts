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
import {publishedTermMap} from '../src/luxury-maincar/published-terms';
import {customerOfferSnapshot} from '../src/luxury-maincar/views';
import {mainCarDocumentTerms} from '../src/luxury-maincar/electronic-source';
const rates={3:4499900,6:4199900,12:3999900};
const draft={termMonthlyFees:rates,businessKind:'LUXURY_MAINCAR',configurationVersion:3,name:'分段主驾',months:3,minimumTermMonths:3,monthlyFeeAmount:4499900,mileagePerMonthKm:2200,excessMileagePriceAmount:1500,energyDescription:'能源自付',conditions:'本单上海使用',vehicleIds:['v'],modelDefinitionIds:['m'],items:[{kind:'BASE_SUBSCRIPTION'}]};
const models=[{id:'m',brand:'合成',name:'GT',modelYear:2024}];
const offer={id:'o1',offerId:'o',version:1,title:'GT',description:'分段主驾',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'无重大损伤',vehicleIds:['v'],productVersionId:'p',policyDraft:{monthlyPolicyDocumentId:'mileage',scenePolicyDocumentId:'scene',specialRestrictions:'上海',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
const docs=[{id:'mileage',type:'usage-policy-luxury-maincar-monthly-v1'},{id:'scene',type:'luxury-scene-policy-v1'}].map(d=>({...d,version:1,content:'已核定正文',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
function product(){const parsed=productDraftInput.parse(draft);return versionSnapshot({...productDraftData(parsed),id:'p',productId:'product',version:1,items:draft.items});}

const base=buildMainCarSnapshot(offer,product(),docs,models);
test('new monthly applications freeze the mileage rule and older signed applications keep their snapshot',()=>{
 const selected=freezeMonthlyApplication(base,3,base.snapshotHash);
 const {monthlyExitRule,monthlyMileageRule,snapshotHash,...old}=selected;
 assert.equal(monthlyExitRule,'CONFIRMED_30D_V1');
 const mileageOnly={...old,monthlyMileageRule};
 const prev=assertMainCarSnapshot({...mileageOnly,snapshotHash:canonicalHash(mileageOnly)});
 assert.equal(prev.monthlyExitRule,undefined);assert.equal(prev.monthlyMileageRule,'SHARED_30D_V1');
 for(const broken of [{...old,monthlyExitRule},{...mileageOnly,monthlyExitRule:'UNKNOWN'}]){
  assert.throws(()=>assertMainCarSnapshot({...broken,snapshotHash:canonicalHash(broken)}));
 }
 assert.equal(monthlyMileageRule,'SHARED_30D_V1');
 assert.equal(assertMainCarSnapshot(selected).snapshotHash,snapshotHash);
 const prior={...old,snapshotHash:canonicalHash(old)};
 assert.equal(assertMainCarSnapshot(prior).snapshotHash,prior.snapshotHash);
 assert.throws(()=>assertMainCarSnapshot({...selected,monthlyMileageRule:undefined}));
 const invalid={...old,monthlyMileageRule:'RESET_ON_RESUME'};
 assert.throws(()=>assertMainCarSnapshot({...invalid,snapshotHash:canonicalHash(invalid)}));
});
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

test('independent term deposits bind to the price version, selection, offer and electronic quote',()=>{
 const termDepositAmounts={3:8000000,6:6500001,12:5600000};
 const selected=productDraftInput.parse({...draft,termDepositAmounts});
 const source=versionSnapshot({...productDraftData(selected),id:'p',productId:'product',version:2,items:draft.items});
 assert.deepEqual(source.termDepositAmounts,termDepositAmounts);
 const listing=buildMainCarSnapshot(offer,source,docs,models);
 assert.deepEqual(customerOfferSnapshot(listing).termDepositAmounts,termDepositAmounts);
 assert.equal(listing.depositKind,'FIXED');
 for(const months of [3,6,12] as const){
  const s=freezeMonthlyApplication(listing,months,listing.snapshotHash);
  const final={...source,months,monthlyFeeAmount:rates[months],benefits:[],mainCarSnapshot:s,depositAmount:termDepositAmounts[months]};
  assert.equal(assertMainCarSnapshot(s).depositAmount,termDepositAmounts[months]);
  assert.equal(assertMainCarSnapshot(s).firstMonthRentFen,rates[months]);
  assertMainCarPrice(s,final);assertProductQuote(source,final,s);assertAgreedFeeComponents(source,final,s);
  assert.throws(()=>assertMainCarPrice(s,{...final,depositAmount:2*rates[months]}));
  assert.throws(()=>assertProductQuote(source,{...final,depositAmount:1},s));
  const {snapshotHash,...body}={...s,depositAmount:1};
  assert.throws(()=>assertMainCarSnapshot({...body,snapshotHash:canonicalHash(body)}));
  const {snapshotHash:omitted,...altered}={...s,termDepositAmounts:{...termDepositAmounts,6:6500000}};
  assert.throws(()=>assertMainCarSnapshot({...altered,snapshotHash:canonicalHash(altered)}));
 }
 assert.equal(freezeMonthlyApplication(base,6,base.snapshotHash).depositAmount,2*rates[6]);
 for(const invalid of [{3:100},null,{...termDepositAmounts,4:1},...[-1,0,0.1,'100',2147483647].map(n=>({...termDepositAmounts,6:n}))]){
  assert.equal(productDraftInput.safeParse({...draft,termDepositAmounts:invalid}).success,false);
 }
 assert.equal(productDraftInput.safeParse({...draft,termMonthlyFees:undefined,termDepositAmounts}).success,false);
});


test('catalogue joins compatible published legacy tiers for display only, never switches the application source',async()=>{
 const {termMonthlyFees,...old}=product();
 const row=(version:number,months:number,monthlyFeeAmount:number)=>{
  const id='v'+version,productVersionId='pv'+version;
  const src={...old,version,productVersionId,monthlyFeeAmount,months};
  const mapping={...offer,id,version,productVersionId};
  const snapshot=buildMainCarSnapshot(mapping,src,docs,models);
  return {...mapping,snapshot,status:'PUBLISHED',productVersion:{...src,id:productVersionId,status:'PUBLISHED'}};
 };
 const a=row(1,3,4512300),b=row(2,6,4112300),stale=row(3,12,4112300),c=row(4,12,3712300);
 stale.productVersion.status='SUSPENDED';
 const prices=async(rows:any[],head=c)=>(await publishedTermMap({mainCarOfferVersion:{findMany:async()=>rows}},[head])).get(head.id);
 const items=await prices([b,c,stale,a]);
 assert.deepEqual(items,[{months:3,monthlyFeeAmount:4512300,depositAmount:9024600},{months:6,monthlyFeeAmount:4112300,depositAmount:8224600},{months:12,monthlyFeeAmount:3712300,depositAmount:7424600}]);
 assert.equal(c.snapshot.termMonthlyFees,undefined);
 assert.throws(()=>freezeMonthlyApplication(c.snapshot,3,c.snapshot.snapshotHash));
 assert.equal((await prices([b,c,stale,a],a)),undefined);
 assert.equal((await prices([c,{...b,status:'DRAFT'},stale])),undefined);
 assert.equal((await prices([c,{...b,productVersion:{...b.productVersion,productId:'another'}}])),undefined);
 assert.equal((await prices([c,{...b,productVersion:{...b.productVersion,status:'SUSPENDED'}}])),undefined);
 assert.equal((await prices([c,{...b,productVersion:{...b.productVersion,monthlyFeeAmount:5}}])),undefined);
 const {snapshotHash,...other}={...b.snapshot,conditionStandard:'不同的车辆约定'};
 assert.equal((await prices([c,{...b,snapshot:{...other,snapshotHash:canonicalHash(other)}}])),undefined);
 const newer=row(5,6,4000000);
 assert.equal((await prices([newer,a,b,c],newer))?.[1].monthlyFeeAmount,4000000);
 const single=await publishedTermMap({},[{...offer,snapshot:base,status:'PUBLISHED'}]);assert.equal(single.size,0);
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
