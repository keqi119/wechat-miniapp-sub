const test=require('node:test'),assert=require('node:assert/strict');
const {offerView,requestView,createMainCarApi}=require('../src/services/maincar');
const {pairedApplication}=require('../src/utils/maincar');
const doc={documentId:'doc',version:1,contentHash:'a'.repeat(64)},ready={ready:true,blockers:[]};
const terms={schema:'LUXURY_MAINCAR_SEGMENTED_V1',offerId:'offer',offerVersionId:'v',version:1,title:'分段主驾',description:'已核定',category:'BUSINESS',models:[{id:'m',brand:'品牌',name:'车型',modelYear:2025}],modelDefinitionIds:['m'],yearMin:2024,yearMax:2026,conditionStandard:'已核定',specialRestrictions:'已披露',months:5,minimumTermMonths:3,validityMonths:12,minimumSegmentMonths:1,monthlyFeeAmount:2000000,depositKind:'TWO_MONTHS',depositAmount:4000000,excessMileagePriceAmount:1500,mileagePolicy:{policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',monthlyAllowanceKm:2300,document:doc},scenePolicy:{policyVersion:'LUXURY_SCENE_V1',document:doc},segmentedPolicy:{refundWorkingDays:7,scarceVehicle:false},snapshotHash:'b'.repeat(64)};
const offer={...terms,id:'v',revision:1,status:'PUBLISHED',canApply:true,applicationReadiness:ready,orderReadiness:ready};
const row={id:'r',revision:0,status:'SUBMITTED',requestedStartDate:'2027-01-01',requestedMonths:1,offerSnapshot:terms,canCancel:true,applicationId:null,application:null,orderReadiness:ready};

test('showroom pricing only accepts complete decreasing periods and uses the lowest tier for display',()=>{
 const current={...offer,months:3,applicationBillingPolicy:'MAINCAR_30D_PREPAID_V1',termMonthlyFees:{3:2000000,6:1900000,12:1800000}};
 const v=offerView(current);
 assert.equal(v.lowestMonthlyFeeText,'¥18,000.00');
 assert.equal(v.termPrices[1].monthlyFeeText,'¥19,000.00');assert.equal(v.monthlyApplication,true);
 assert.throws(()=>offerView({...current,termMonthlyFees:{3:2000000,6:1900000,12:1900000}}));
 assert.throws(()=>offerView({...current,termMonthlyFees:{3:2000000,6:1900000}}));
 assert.equal(offerView(offer).monthlyApplication,false);
});
test('monthly application payload and readback require the same price source and duration',async()=>{
 const billingPolicy='MAINCAR_30D_PREPAID_V1',offerSnapshotHash=terms.snapshotHash;
 const body={billingPolicy,offerSnapshotHash,offerVersionId:'v',subscriptionMonths:6,requestedStartDate:row.requestedStartDate,consents:[{documentId:'d',version:1}]};
 const receipt={...row,requestedMonths:6,offerSnapshot:{...terms,months:6,baseMonths:3,termMonthlyFees:{3:2200000,6:2000000,12:1800000},billingPolicy,baseOfferSnapshotHash:offerSnapshotHash,firstMonthRentFen:terms.monthlyFeeAmount,minimumSegmentMonths:0}};
 const db=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]),calls=[],replies=[row,receipt,receipt];
 const api=createMainCarApi({storageKey:'s',apiBase:'https://local.invalid'},o=>{calls.push(o.data);o.success({statusCode:200,data:replies.shift()});},{getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k)});
 for(const patch of [{subscriptionMonths:4},{requestedMonths:1},{billingPolicy:'invalid'},{offerSnapshotHash:'bad'}])await assert.rejects(api.submitMainCar({...body,...patch}));
 assert.equal(calls.length,0);await assert.rejects(api.submitMainCar(body));
 const saved=await api.submitMainCar({...body,subscriptionMonths:12});
 assert.equal(saved.requestedMonths,6);assert.equal(calls[0].requestedMonths,undefined);
 assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].subscriptionMonths,6);
 assert.throws(()=>requestView({...receipt,requestedMonths:3}));
 assert.throws(()=>requestView({...receipt,offerSnapshot:{...receipt.offerSnapshot,firstMonthRentFen:1}}));
});
test('current main-car policy accepts matching scene family and rejects mixed restoration or penalty rules',()=>{
 const policy={...terms.segmentedPolicy,commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2',temporaryCompensationDailyAmount:0,noCarCompensationDailyAmount:0,restorationCalendarDays:7,restorationHolidayTreatment:'STATE_COUNCIL_HOLIDAY_PAUSE',incidentRateBasisPoints:3000,severeBreachMonths:2,ordinaryBreachAfterHours:72};
 const current={...offer,segmentedPolicy:policy,scenePolicy:{...terms.scenePolicy,policyVersion:'LUXURY_SCENE_V2'}};
 assert.equal(offerView(current).currentCommercial,true);
 assert.match(offerView(current).restorationText,/放假/);
 assert.throws(()=>offerView({...current,scenePolicy:terms.scenePolicy}));
 const r4=offerView({...current,documentRelease:'R4',scenePolicy:{...current.scenePolicy,pricingRule:'SCENE_DAILY_RENT_V1'}});
 assert.equal(r4.depositLabel,'履约保证金');
 assert.doesNotMatch(r4.breachText,/月费/);
 // Existing published V2 offers are still entry points for new applications.
 for(const item of [offerView(current),r4]){
  assert.equal(item.depositLabel,'履约保证金');
  assert.match(item.breachText,/事实.*程序.*合同载明.*一次性.*全部履约保证金.*不予返还/);
  assert.match(item.breachText,/同一损失.*不重复/);
  assert.doesNotMatch(item.breachText,/月费|冲抵|补足/);
 }
 for(const patch of [{temporaryCompensationDailyAmount:50000},{restorationCalendarDays:3},{severeBreachMonths:1},{incidentRateBasisPoints:0}])assert.throws(()=>offerView({...current,segmentedPolicy:{...policy,...patch}}));
 assert.equal(offerView(offer).currentCommercial,false);
});
test('segmented offers validate a product allowance and two fees without accepting hybrid quarter terms',()=>{const v=offerView(offer);assert.equal(v.segmented,true);assert.equal(v.mileageText,'每服务月 2300 公里，不结转');for(const patch of [{depositAmount:6000000},{minimumTermMonths:1},{mileagePolicy:{...terms.mileagePolicy,monthlyAllowanceKm:-1}},{validityMonths:3}])assert.throws(()=>offerView({...offer,...patch}));assert.equal(requestView(row).requestedMonths,1);assert.throws(()=>requestView({...row,requestedMonths:6}));});
test('one month final plan pairs with five available months and three-month commitment',()=>{const policy={policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',packageSnapshotHash:terms.snapshotHash,baseAllowanceKm:2300,documentId:'doc',documentVersion:1,templateHash:doc.contentHash,hash:'c'.repeat(64),content:'已核定月度规则',excessPriceAmount:1500};const plan={id:'p',revision:1,months:1,product:{months:5,minimumTermMonths:3},monthlyFeeAmount:2000000,depositAmount:4000000,excessMileagePriceAmount:1500,usagePolicy:policy,usagePolicyVersion:policy.policyVersion,contractMode:'ELECTRONIC',termsComplete:true,commercialHash:'d'.repeat(64),startDateText:'2027-01-01',notes:'已核定',energyText:'自理',benefits:[]};const app={id:'a',revision:1,status:'AWAITING_CONFIRMATION',finalPlan:plan};assert.equal(pairedApplication(app,{...row,terms,applicationId:'a',application:app}).finalPlan.complete,true);assert.equal(pairedApplication({...app,finalPlan:{...plan,months:3}},{...row,terms,applicationId:'a',application:app}).finalPlan.complete,false);});
test('unknown first request freezes selected months and safe receipt must echo them',async()=>{const config={storageKey:'s',apiBase:'https://local.invalid'},db=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]),calls=[],replies=[];const platform={getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k)};const api=createMainCarApi(config,o=>{calls.push(o);const reply=replies.shift();reply?o.success({statusCode:200,data:reply}):o.fail();},platform);const body={offerVersionId:'v',requestedStartDate:row.requestedStartDate,requestedMonths:1,consents:[{documentId:'d',version:1}]};await assert.rejects(api.submitMainCar(body));replies.push(row,row);await api.submitMainCar({...body,requestedMonths:2});assert.equal(calls[0].data.requestedMonths,1);assert.deepEqual(calls[0].data,calls[1].data);});
