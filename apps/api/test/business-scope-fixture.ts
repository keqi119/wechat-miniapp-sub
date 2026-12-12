import {miniappRegistry} from '../src/integrations/miniapp-config';

/** A controller fixture uses the same verified session fields that Access supplies. */
export function standardCustomerRequest(customerId:string){
 const appId=miniappRegistry().legacyAppId;
 return {customer:{id:customerId},session:{id:'synthetic-session-'+customerId,customerId,appId},miniappAppId:appId};
}
export function standardOrderSource(id:string,customerId='customer'){
 const product={id:'product-'+id,businessKind:'STANDARD_SUBSCRIPTION'};
 const plan={id:'plan-'+id,vehicleId:'vehicle-'+id,productVersionId:product.id,productVersion:product};
 return {id,customerId,businessKind:'STANDARD_SUBSCRIPTION',application:{id:'application-'+id,customerId,businessKind:'STANDARD_SUBSCRIPTION',vehicleId:plan.vehicleId,subscriptionPlanId:plan.id,subscriptionPlan:plan}};
}
