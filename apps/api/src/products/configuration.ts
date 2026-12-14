import {ensure} from '../common/errors';
import {productDraftInput,SELF_PAID_ENERGY,type ProductDraft} from './types';

/** Inputs contain modules; stored versions and public snapshots contain derived totals. */
export function productDraftData(input:ProductDraft){
 const {items,...fields}=input;
 const scoped={...fields,businessKind:input.businessKind??'STANDARD_SUBSCRIPTION'};
 return input.configurationVersion===2?{...scoped,monthlyFeeAmount:input.baseFeeAmount+input.mileageMonthlyFeeAmount,energyDescription:SELF_PAID_ENERGY}:{...scoped,configurationVersion:input.configurationVersion===3?3:1};
}
export function storedProductDraft(version:any):ProductDraft{
 ensure(version.configurationVersion===undefined||[1,2,3].includes(version.configurationVersion),409,'PRODUCT_CONFIGURATION_INVALID','产品配置版本无效');
 ensure(version.configurationVersion!==3||version.businessKind==='LUXURY_MAINCAR',409,'PRODUCT_CONFIGURATION_INVALID','分段配置仅适用于主驾产品');
 const keys=['name','months','conditions','vehicleIds','modelDefinitionIds','mileagePerMonthKm','excessMileagePriceAmount'];
 // Historic V2 luxury packages used the original module schema. Provenance
 // backfill must not make their immutable commercial snapshot unreadable.
 if(version.businessKind==='LUXURY_MAINCAR'||version.businessKind==='LUXURY_LEGACY'&&version.configurationVersion!==2)keys.push('businessKind','configurationVersion');
 if(version.configurationVersion===2)keys.push('configurationVersion','baseFeeAmount','mileageMonthlyFeeAmount','swapPolicy');else keys.push('monthlyFeeAmount','energyDescription');
 if(version.customerBaas!=null)keys.push('customerBaas');
 if(version.termDepositAmounts!=null)keys.push('termDepositAmounts');
 if(version.termMonthlyFees!=null)keys.push('termMonthlyFees');
 if(version.scarceVehicle!=null)keys.push('scarceVehicle');
 if(version.minimumTermMonths!=null)keys.push('minimumTermMonths');
 const items=(version.items||[]).map((item:any)=>item.kind==='BASE_SUBSCRIPTION'?{kind:item.kind}:{kind:item.kind,benefitVersionId:item.benefitVersionId||item.benefitVersion?.id});
 const draft=productDraftInput.parse({...Object.fromEntries(keys.map(key=>[key,version[key]])),items});
 if(draft.configurationVersion===2)ensure(version.monthlyFeeAmount===draft.baseFeeAmount+draft.mileageMonthlyFeeAmount&&version.energyDescription===SELF_PAID_ENERGY,409,'PRODUCT_CONFIGURATION_INVALID','产品月费或能源说明与模块配置不一致');
 return draft;
}
