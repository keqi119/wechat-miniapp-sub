import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quarterlyTerms} from './usage-quarterly-fixtures';
import {canonicalHash} from '../src/customers/types';
import {freezeSwapPolicy} from '../src/swap-purchases/policy';
import {freezeUsagePricing} from '../src/usage/pricing';
import {parseStageSnapshot,stagePeriods} from '../src/order-service-stages/source';
test('quarter pricing survives strict INITIAL stage validation while monthly disguises are rejected',async()=>{
 const terms={...await quarterlyTerms(),productSnapshot:{configurationVersion:2,productId:'product',productVersionId:'version',version:1,name:'Quarter',months:3,baseFeeAmount:2999900,mileageMonthlyFeeAmount:0,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:175,energyDescription:'充换电费用由客户自付',conditions:'Synthetic',vehicleIds:['car'],modelDefinitionIds:[],benefits:[],swapPolicy:{version:2,period:'TERM',includedCount:0,extraFeeAmount:100}},commercialHash:canonicalHash('synthetic-commercial')},order={id:'order',customerId:'customer',finalPlanSnapshot:terms};
 const s:any={version:1,kind:'INITIAL',identity:{serviceStageId:'initial-stage',orderId:'order',customerId:'customer',sequence:1,previousStageId:null,vehicleId:'car',assignmentId:'assignment',ownerId:null},period:{startDate:'2024-01-31',endDate:'2024-04-30',months:3,firstPeriodSequence:1,lastPeriodSequence:3},termsSnapshot:terms,usagePricing:freezeUsagePricing(terms),swapPolicy:freezeSwapPolicy({finalPlanSnapshot:terms}),billingSchedule:stagePeriods('2024-01-31',3,1,2999900),source:{originalTermsHash:canonicalHash(terms),product:null,agreement:{originalContractId:null,originalArchiveVersionId:null,originalArchiveHash:null,priorTermsVersionId:null,priorTermsHash:canonicalHash(terms),changeId:null,quoteId:null,quoteRevision:null,commercialHash:terms.commercialHash,approvedArchiveVersionId:null,approvedArchiveHash:null,document:null}}};
 assert.equal(parseStageSnapshot(s,order).usagePricing.quarterAllowanceKm,4500);
 for(const values of [{settlementMonths:1},{baseAllowanceKm:1500},{quarterAllowanceKm:1500},{policyVersion:'USAGE_V2'}])assert.throws(()=>parseStageSnapshot({...s,usagePricing:{...s.usagePricing,...values}},order));
});
