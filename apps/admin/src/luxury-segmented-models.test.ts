import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceDraft,approvedPolicy} from './luxury/models.ts';
import {luxuryFixedValues,luxuryFinalPlanFields} from './luxury-final-plan.ts';
import type {FinalPlanDefaults} from './final-plan-defaults.ts';

const input={name:'分段主驾',monthlyYuan:'19234.05',sixMonthlyYuan:'18500.04',twelveMonthlyYuan:'16499.99',excessYuan:'15',energyDescription:'能源自理',conditions:'已核定条件',scarceVehicle:false,modelDefinitionIds:['model'],months:'3',mileagePerMonthKm:'2300',minimumTermMonths:'3'};
test('new maincar product freezes version 3, three-month reference and monthly allowance',()=>{
 const result=sourceDraft(input);
 assert.equal(result.configurationVersion,3);assert.equal(result.months,3);assert.equal(result.minimumTermMonths,3);assert.equal(result.mileagePerMonthKm,2300);assert.equal(result.monthlyFeeAmount,1923405);assert.equal(result.excessMileagePriceAmount,1500);
 for(const patch of [{months:'5'},{months:'2'},{months:'13'},{mileagePerMonthKm:''},{mileagePerMonthKm:'1.5'},{minimumTermMonths:'2'}])assert.throws(()=>sourceDraft({...input,...patch}));
});
test('monthly policy is exact, approved and separate from historical quarter policy',()=>{
 const doc={type:'usage-policy-luxury-maincar-monthly-v1',status:'PUBLISHED',version:1,confirmedBy:'staff',confirmedAt:'2026-12-03'};
 assert.equal(approvedPolicy(doc,'monthly' as any),true);assert.equal(approvedPolicy(doc,'quarter'),false);assert.equal(approvedPolicy({...doc,confirmedAt:''},'monthly' as any),false);
});
test('one-month first segment retains three-month commitment and two locked fees deposit',()=>{
 const defaults={luxuryPackage:{schema:'LUXURY_MAINCAR_SEGMENTED_V1',monthlyFeeAmount:1923405,months:5,minimumTermMonths:3,requestedMonths:1,depositKind:'TWO_MONTHS',depositAmount:3846810},values:{monthlyFeeAmount:1923405,months:1,depositKind:'TWO_MONTHS',depositAmount:3846810}} as unknown as FinalPlanDefaults;
 assert.equal(luxuryFixedValues(defaults).months,1);assert.equal(luxuryFixedValues(defaults).depositKind,'TWO_MONTHS');
 assert.equal(luxuryFinalPlanFields([{key:'months',label:'本次月数'}],defaults)[0].min,1);
 assert.throws(()=>luxuryFixedValues({...defaults,values:{...defaults.values,depositAmount:6000000}}));
 assert.throws(()=>luxuryFixedValues({...defaults,values:{...defaults.values,months:2}}));
});
