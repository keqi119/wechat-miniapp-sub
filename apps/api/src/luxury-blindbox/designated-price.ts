import {canonicalHash} from '../customers/types';
import {DAY_MS,exactKeys,instant,integer,money,roundedFen,source} from '../luxury-scenarios/pricing-types';

export const designatedPricingRule='BLIND_BOX_DESIGNATED_V1';
const designatedDailyFen=99_900;
const switchServiceFen=80_000;
const outsideTransportPerKmFen=750n;

export interface DesignatedQuoteInput{
 termsSourceId:string;
 segmentStartAt:number;
 segmentEndAt:number;
 startAt:number;
 days:number;
 region:'INSIDE_OUTER_RING'|'OUTSIDE_OUTER_RING';
 distanceMeters:number;
 distanceEvidenceId:string;
}

/** Customer estimate. Transport stays unknown until the route is verified. */
export function designationSubtotal(days:number){
 integer(days,'days',14);
 if(days<3)throw new RangeError('days');
 const designatedFeeFen=designatedDailyFen*days;
 return {dailyFen:designatedDailyFen,designatedFeeFen,serviceFeeFen:switchServiceFen,
  subtotalFen:money(designatedFeeFen+switchServiceFen,'subtotalFen')};
}

export function quoteDesignatedVehicle(input:DesignatedQuoteInput){
 exactKeys(input,['termsSourceId','segmentStartAt','segmentEndAt','startAt','days','region','distanceMeters','distanceEvidenceId']);
 source(input.termsSourceId,'termsSourceId');
 source(input.distanceEvidenceId,'distanceEvidenceId');
 instant(input.segmentStartAt,'segmentStartAt');
 instant(input.segmentEndAt,'segmentEndAt');
 instant(input.startAt,'startAt');
 const {designatedFeeFen,subtotalFen}=designationSubtotal(input.days);
 const endAt=instant(input.startAt+input.days*DAY_MS,'endAt');
 if(input.startAt<input.segmentStartAt||endAt>input.segmentEndAt)throw new RangeError('segment window');
 integer(input.distanceMeters,'distanceMeters');
 if(input.region!=='INSIDE_OUTER_RING'&&input.region!=='OUTSIDE_OUTER_RING')throw new TypeError('region');

 const transportFen=input.region==='INSIDE_OUTER_RING'?0:roundedFen(BigInt(input.distanceMeters)*outsideTransportPerKmFen,1000n);
 const quote={
  terms:{...input},pricingRule:designatedPricingRule,startAt:input.startAt,endAt,
  returnDisposition:endAt===input.segmentEndAt?'END_SEGMENT' as const:'RESTORE_PACKAGE' as const,
  chargeDays:input.days,dailyDesignatedFen:designatedDailyFen,designatedFeeFen,serviceFeeFen:switchServiceFen,transportFen,
  totalFen:money(subtotalFen+transportFen,'totalFen'),
 };
 return {...quote,quoteHash:canonicalHash(quote)};
}

export type DesignatedQuote=ReturnType<typeof quoteDesignatedVehicle>;
type EarlyReturnInput={
 quote:DesignatedQuote;
 expectedQuoteHash:string;
 actualStartAt:number;
 actualReturnAt:number;
 performedTransportFen:number;
};

export function settleDesignatedEarlyReturn(input:EarlyReturnInput){
 exactKeys(input,['quote','expectedQuoteHash','actualStartAt','actualReturnAt','performedTransportFen']);
 const {quote,expectedQuoteHash,actualStartAt,actualReturnAt}=input;
 // The caller supplies the digest from the stored confirmed quote, independently of the receipt.
 if(!/^[a-f0-9]{64}$/.test(expectedQuoteHash)||quote.quoteHash!==expectedQuoteHash||
    canonicalHash(quoteDesignatedVehicle(quote.terms))!==canonicalHash(quote)){
  throw new RangeError('confirmed quote has changed');
 }
 instant(actualStartAt,'actualStartAt');
 instant(actualReturnAt,'actualReturnAt');
 money(input.performedTransportFen,'performedTransportFen');
 if(actualReturnAt<=actualStartAt||actualReturnAt>=quote.endAt)throw new RangeError('actual early return interval');

 const chargeDays=Math.min(quote.chargeDays,Math.max(3,Math.ceil((actualReturnAt-actualStartAt)/DAY_MS)));
 const designatedFeeFen=chargeDays*quote.dailyDesignatedFen;
 const transportFen=Math.min(quote.transportFen,input.performedTransportFen);
 const totalFen=money(designatedFeeFen+quote.serviceFeeFen+transportFen,'totalFen');
 return {
  quoteHash:expectedQuoteHash,chargeDays,designatedFeeFen,serviceFeeFen:quote.serviceFeeFen,transportFen,totalFen,
  refundFen:money(quote.totalFen-totalFen,'refundFen'),
 };
}
