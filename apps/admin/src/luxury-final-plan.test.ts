import test from 'node:test';import assert from 'node:assert/strict';
import {luxuryFinalPlanFields,luxuryFinalPlanBody,preparedPlanBody,luxuryFixedValues} from './luxury-final-plan.ts';
import {electronicPlanFields} from './electronic-source-model.ts';
import {finalPlanInitial,loadFinalPlanDefaults,type FinalPlanDefaults} from './final-plan-defaults.ts';
import {reviewedPrepaidTerms} from './luxury/maincar-prepaid.ts';
const defaults={applicationId:'a',revision:1,source:{productId:'p',productVersionId:'pv',version:1,name:'季度套餐',hash:'a'.repeat(64)},luxuryPackage:{monthlyFeeAmount:2999900,months:3,depositKind:'FIXED',depositAmount:6000000},values:{monthlyFeeAmount:2999900,months:3,depositKind:'FIXED',depositAmount:6000000,commercialTerms:{},agreedFeeComponents:{baseFeeAmount:2999900,mileageMonthlyFeeAmount:0}},missingFields:[]} as unknown as FinalPlanDefaults;
const prepaid=(months=6)=>({...defaults,contractMode:'ELECTRONIC',
 luxuryPackage:{...defaults.luxuryPackage!,schema:'LUXURY_MAINCAR_SEGMENTED_V1',billingPolicy:'MAINCAR_30D_PREPAID_V1',months,minimumSegmentMonths:0,firstMonthRentFen:2999900,minimumTermMonths:3,requestedMonths:months,depositKind:'TWO_MONTHS',depositAmount:5999800,termMonthlyFees:{3:2999900+(months-3)*100,6:2999900+(months-6)*100,12:2999900+(months-12)*100}},
 values:{...defaults.values,months,depositKind:'TWO_MONTHS',depositAmount:5999800,agreedFeeComponents:undefined}});
test('custom deposits follow the selected prepaid term from defaults through the electronic proposal',async()=>{
 const termMonthlyFees={3:3310425,6:2830100,12:2200000},termDepositAmounts={3:7900023,6:3912356,12:1234488};
 for(const months of [3,6,12] as const){
  const base=prepaid(months),monthlyFeeAmount=termMonthlyFees[months],depositAmount=termDepositAmounts[months];
  const commercialTerms={vehicleIdentification:'合成测试车辆',customerAddress:'测试地址',handoverArrangement:'按测试安排交付'};
  const mainCarR4={platformContact:'测试联系人',collectionChannel:'合同收款渠道',refundPayer:'退款主体',insuranceDetails:'保险披露详情',insuranceReference:'披露材料编号',explanationReference:'说明编号'};
  const source={...base.luxuryPackage,documentRelease:'R4',snapshotHash:'1'.repeat(64),monthlyFeeAmount,firstMonthRentFen:monthlyFeeAmount,depositAmount,depositKind:'FIXED',termMonthlyFees,termDepositAmounts};
  const values={...base.values,monthlyFeeAmount,depositAmount,depositKind:'FIXED',productSourceHash:base.source.hash,mileagePerMonthKm:1500,excessMileagePriceAmount:1200,energyDescription:'测试能源',conditions:'合成资料',benefits:[],commercialTerms};
  const response={...base,luxuryPackage:source,values};
  const d=await loadFinalPlanDefaults(async()=>response,'a');
  const initial=finalPlanInitial({id:'a',luxuryPackage:source,finalPlan:{depositAmount:monthlyFeeAmount*2}},undefined,d);
  assert.equal(initial.depositKind,'FIXED');assert.equal(initial.depositAmount,depositAmount);
  const field=luxuryFinalPlanFields([{key:'depositAmount',label:'保证金',creditDerived:true}],d).find(f=>f.key==='depositAmount')!;
  assert.equal(field.readOnly,true);assert.equal(field.creditDerived,false);assert.equal(field.submit,false);
  assert.match(String(field.hint),/所选周期/);assert.doesNotMatch(String(field.hint),/两个月|两个锁定/);
  const body=preparedPlanBody({...commercialTerms,...mainCarR4,months,monthlyFeeAmount,depositAmount:1},d);
  assert.equal(body.months,months);assert.equal(body.monthlyFeeAmount,monthlyFeeAmount);assert.equal(body.depositAmount,depositAmount);
  assert.deepEqual(body.commercialTerms,{...commercialTerms,mainCarR4});
  for(const change of [{depositKind:'TWO_MONTHS'},{depositAmount:monthlyFeeAmount*2},{depositAmount:depositAmount+1},{depositAmount:0}])
   await assert.rejects(loadFinalPlanDefaults(async()=>({...response,values:{...values,...change}}),'a'));
  for(const change of [{termDepositAmounts:undefined},{depositKind:'TWO_MONTHS'},{termDepositAmounts:{...termDepositAmounts,[months]:depositAmount+1}},
   {termDepositAmounts:{...termDepositAmounts,12:0}},{termDepositAmounts:{...termDepositAmounts,3:2147483647}},{billingPolicy:undefined},{requestedMonths:1}])
   await assert.rejects(loadFinalPlanDefaults(async()=>({...response,luxuryPackage:{...source,...change}}),'a'));
 }
});
test('an explicit deposit equal to twice the rent still keeps its fixed source, legacy keeps its multiplier',()=>{
 const base=prepaid(6);
 const d={...base,luxuryPackage:{...base.luxuryPackage,termDepositAmounts:{3:6000000,6:base.luxuryPackage.depositAmount,12:5500000},depositKind:'FIXED'},values:{...base.values,depositKind:'FIXED'}};
 assert.equal(luxuryFixedValues(d).depositKind,'FIXED');
 assert.equal(luxuryFixedValues(base).depositKind,'TWO_MONTHS');
 assert.throws(()=>luxuryFixedValues({...d,values:base.values}));
 assert.throws(()=>luxuryFixedValues({...base,values:d.values}));
});

test('monthly prepayment locks the selected total term and quotes one month independently of that duration',()=>{
 for(const months of [3,6,12]){
  const d=prepaid(months),field=luxuryFinalPlanFields([{key:'months',label:'月数'}],d)[0];
  assert.equal(field.label,'订阅周期（月）');assert.equal(field.readOnly,true);
  assert.equal(field.min,months);assert.equal(field.max,months);
  const body=preparedPlanBody({months,monthlyFeeAmount:2999900},d);
  assert.equal(body.months,months);assert.equal(body.depositAmount,5999800);
  assert.equal('firstMonthRentFen' in body,false);assert.equal('mainCarR4' in (body.commercialTerms as object),false);
  assert.throws(()=>preparedPlanBody({months:1,monthlyFeeAmount:2999900},d));
 }
});
test('prepayment refuses incomplete or mismatched sources while unmarked applications keep their earlier behavior',()=>{
 for(const n of [1,2,4,5,7,9,13])assert.throws(()=>luxuryFixedValues(prepaid(n)),/周期/);
 const d=prepaid(3);
 for(const mismatch of [{firstMonthRentFen:undefined},{firstMonthRentFen:0},{firstMonthRentFen:2999901},{firstMonthRentFen:2999900.2},{minimumSegmentMonths:1},{months:6},{schema:undefined},{billingPolicy:'UNRECOGNIZED'}]){
  assert.throws(()=>luxuryFixedValues({...d,luxuryPackage:{...d.luxuryPackage,...mismatch}}));
 }
 assert.throws(()=>luxuryFixedValues({...d,values:{...d.values,months:1}}));
 assert.throws(()=>luxuryFixedValues({...d,luxuryPackage:{...d.luxuryPackage,termMonthlyFees:undefined}}));
 assert.throws(()=>luxuryFixedValues({...d,contractMode:'OFFLINE'}));
 const legacy=prepaid(1);
 assert.equal(luxuryFixedValues({...legacy,luxuryPackage:{...legacy.luxuryPackage,billingPolicy:undefined,firstMonthRentFen:undefined}}).months,1);
});
test('tiered prepayment uses the selected price and rejects the baseline price on six and twelve-month plans',()=>{
 const termMonthlyFees={3:3000000,6:2999900,12:2500000};
 for(const months of [3,6,12] as const){
  const d=prepaid(months),monthlyFeeAmount=termMonthlyFees[months],depositAmount=monthlyFeeAmount*2;
  const current={...d,luxuryPackage:{...d.luxuryPackage,monthlyFeeAmount,firstMonthRentFen:monthlyFeeAmount,depositAmount,termMonthlyFees},values:{...d.values,monthlyFeeAmount,depositAmount}};
  assert.equal(luxuryFixedValues(current).monthlyFeeAmount,monthlyFeeAmount);
  assert.equal(preparedPlanBody({months,monthlyFeeAmount},current).depositAmount,depositAmount);
  if(months!==3){
   assert.throws(()=>preparedPlanBody({months,monthlyFeeAmount:termMonthlyFees[3]},current));
   assert.throws(()=>luxuryFixedValues({...current,luxuryPackage:{...current.luxuryPackage,monthlyFeeAmount:termMonthlyFees[3],firstMonthRentFen:termMonthlyFees[3],depositAmount:6000000},values:{...current.values,monthlyFeeAmount:termMonthlyFees[3],depositAmount:6000000}}));
  }
 }
});
test('candidate review compares term, monthly and deposit to the frozen application only',()=>{
 const d=prepaid(6);
 assert.equal(reviewedPrepaidTerms(undefined,d.values),undefined);
 assert.equal(reviewedPrepaidTerms(d.luxuryPackage,d.values)?.ok,true);
 for(const change of [{months:1},{monthlyFeeAmount:1},{depositAmount:3}])
  assert.equal(reviewedPrepaidTerms(d.luxuryPackage,{...d.values,...change})?.ok,false);
 assert.throws(()=>finalPlanInitial({id:'a',luxuryPackage:prepaid(12).luxuryPackage},undefined,d));
 assert.throws(()=>finalPlanInitial({id:'a',luxuryPackage:d.luxuryPackage},undefined,defaults));
 assert.throws(()=>finalPlanInitial({id:'a',luxuryPackage:{...d.luxuryPackage,documentRelease:'R4'}},undefined,d));
 assert.throws(()=>finalPlanInitial({id:'a',luxuryPackage:{...d.luxuryPackage,snapshotHash:'1'.repeat(64)}},undefined,d));
});
test('frozen luxury defaults replace historical adjustments and credit-derived display',()=>{
 const value=finalPlanInitial({id:'a',finalPlan:{monthlyFeeAmount:1,months:12,depositAmount:0,priceAdjustmentReason:'旧报价',pricingMode:'V1_ONE_FEN'}},undefined,defaults);
 assert.equal(value.monthlyFeeAmount,2999900);assert.equal(value.months,3);assert.equal(value.depositAmount,6000000);assert.equal(value.pricingMode,'STANDARD');
 const fields=luxuryFinalPlanFields([{key:'depositAmount',label:'押金',creditDerived:true,submit:false},{key:'months',label:'月数',min:12},{key:'monthlyFeeAmount',label:'月费'},{key:'pricingMode',label:'报价方式'}],defaults);
 assert.equal(fields.find(f=>f.key==='depositAmount')?.creditDerived,false);assert.equal(fields.find(f=>f.key==='months')?.min,3);assert.equal(fields.find(f=>f.key==='monthlyFeeAmount')?.readOnly,true);assert.equal(fields.some(f=>f.key==='pricingMode'),false);
});
test('luxury submit uses server fixed deposit and rejects any edited monthly/term',()=>{
 assert.equal(luxuryFinalPlanBody({monthlyFeeAmount:2999900,months:3},defaults).depositAmount,6000000);
 assert.throws(()=>luxuryFinalPlanBody({monthlyFeeAmount:1,months:3},defaults));
 const plain={...defaults,luxuryPackage:undefined};assert.deepEqual(luxuryFinalPlanBody({months:12},plain),{months:12});
});

test('segmented R4 plan keeps the original monthly price, pre-fills saved facts and nests the signed details without EV fee components',()=>{
 const commercialTerms={vehicleIdentification:'实车 VIN',customerAddress:'签约地址',handoverArrangement:'交付地和现场联系人'};
 const terms={platformContact:'平台联系信息',collectionChannel:'合同收款渠道',refundPayer:'退款主体',insuranceDetails:'保险披露详情',insuranceReference:'披露材料编号',explanationReference:'说明接收记录'};
 const r4:FinalPlanDefaults={...defaults,contractMode:'ELECTRONIC',luxuryPackage:{...defaults.luxuryPackage!,schema:'LUXURY_MAINCAR_SEGMENTED_V1',documentRelease:'R4',minimumTermMonths:3,requestedMonths:1,depositKind:'TWO_MONTHS',depositAmount:5999800},values:{...defaults.values,months:1,depositKind:'TWO_MONTHS',depositAmount:5999800,commercialTerms,agreedFeeComponents:undefined}};
 const fields=luxuryFinalPlanFields(electronicPlanFields([]),r4);
 for(const name of Object.keys(terms))assert.equal(fields.find(f=>f.key===name)?.required,true);
 assert.equal(fields.some(f=>f.key.startsWith('agreed')),false);
 const initial=finalPlanInitial({id:'a',finalPlan:{commercialTerms:{...commercialTerms,mainCarR4:terms}}},undefined,r4);
 assert.equal(initial.insuranceReference,terms.insuranceReference);
 assert.equal(finalPlanInitial({id:'a'},undefined,r4).insuranceReference,'');
 const changed=finalPlanInitial({id:'a',finalPlan:{commercialTerms:{...commercialTerms,vehicleIdentification:'其他实车',mainCarR4:terms}}},undefined,r4);
 assert.equal(changed.insuranceReference,'');assert.equal(changed.vehicleIdentification,'实车 VIN');
 const raw={...commercialTerms,...terms,months:1,monthlyFeeAmount:2999900};
 const updated=prepaid(6),supplemented={...updated,luxuryPackage:{...updated.luxuryPackage,documentRelease:'R4'}};
 assert.equal(luxuryFinalPlanFields([{key:'months',label:'月数'}],supplemented)[0].label,'订阅周期（月）');
 assert.deepEqual(preparedPlanBody({...raw,months:6},supplemented).commercialTerms,{...commercialTerms,mainCarR4:terms});
 const result=preparedPlanBody(raw,r4);
 assert.deepEqual(result.commercialTerms,{...commercialTerms,mainCarR4:terms});
 assert.equal('agreedFeeComponents' in result,false);
 assert.equal('platformContact' in result,false);
 for(const value of [' ', '字'.repeat(501),undefined])assert.throws(()=>preparedPlanBody({...raw,insuranceDetails:value},r4),/保险/);
 const old={...r4,luxuryPackage:{...r4.luxuryPackage!,documentRelease:undefined}};
 assert.equal(luxuryFinalPlanFields(electronicPlanFields([]),old).some(f=>f.key==='insuranceDetails'),false);
 assert.deepEqual(preparedPlanBody(raw,old).commercialTerms,commercialTerms);
});
