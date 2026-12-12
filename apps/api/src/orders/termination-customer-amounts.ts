import {canonicalHash} from '../customers/types';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {currentFacts} from '../luxury-scenarios/exception-facts';

/** Annual settlement has its own customer confirmation. The existing exit amount
 * response remains necessary for a sourced scene unperformed-service refund. */
export async function customerTerminationAmounts(tx:any,order:any,statement:any){
 if(!statement||!isSegmentedMainCar(order))return {settlementSource:statement,settlementSourcePurpose:null};
 const scope={orderId:order.id,customerId:order.customerId};
 const cases=await tx.luxuryFulfillmentCase.findMany({where:{...scope,facts:{some:{kind:'EXIT_REQUESTED'}}},include:{booking:true,facts:{orderBy:{revision:'asc'}}}});
 for(const record of cases){
  const booking=record.booking;
  if(record.orderId!==scope.orderId||record.customerId!==scope.customerId||booking?.id!==record.bookingId||booking.orderId!==scope.orderId||booking.customerId!==scope.customerId||booking.reason!=='CUSTOMER_SCENE'||record.facts.length!==record.revision)continue;
  const exit=currentFacts(record.id,record.facts).find(f=>f.kind==='EXIT_REQUESTED'),source=exit?.sourceJson,eligibility=source?.eligibilitySource;
  if(!exit||exit.actorId!==scope.customerId||!eligibility||!source.remedies?.includes('REFUND_UNPERFORMED_PREPAYMENT')||source.eligibilityHash!==canonicalHash(eligibility)||eligibility.caseId!==record.id||eligibility.bookingId!==booking.id||eligibility.orderId!==scope.orderId||eligibility.customerId!==scope.customerId)continue;
  const entitlement=await tx.luxurySettlement.findFirst({where:{...scope,id:source.settlementId,caseId:record.id,sourceHash:source.settlementHash}});
  if(!entitlement||entitlement.caseId!==record.id||entitlement.orderId!==scope.orderId||entitlement.customerId!==scope.customerId||entitlement.sourceHash!==source.settlementHash||canonicalHash(entitlement.sourceJson)!==entitlement.sourceHash||!entitlement.calculationJson?.qualifiesForExit)continue;
  if(await tx.luxurySettlementLine.count({where:{...scope,settlement:{caseId:record.id},kind:'UNPERFORMED_SERVICE_REDUCTION'}}))continue;
  return {settlementSource:statement,settlementSourcePurpose:'SCENE_UNPERFORMED_REFUND' as const};
 }
 return {settlementSource:null,settlementSourcePurpose:null};
}
