import {drawPlan,initialMonths,stockEnd} from './term-plan';
import {flexRule} from './flex-policy';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {dateOnly} from '../billing/rules';
import {annualExpiry} from '../luxury-subscription/rules';
import {shanghaiDay} from '../usage/rules';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxR4RuleVersion} from './r4-documents';
import {parseBlindBoxR4Terms,type BlindBoxR4Terms} from './r4-order-terms';
import type {BlindBoxReservation,BlindBoxReservationOwner} from './reservations';

type QuoteRequest=BlindBoxReservationOwner & {id:string;poolVersionId:string;packageHash:string;segmentMonths:number};
export type BlindBoxInitialDisclosure={
 lessorName:string;platformName:string;partiesHash:string;lessorHash:string;
 orderTerms?:BlindBoxR4Terms;
 sharingNotice:{id:string;version:number;title:string;content:string;contentHash:string};
};

export function checkInitialBlindBoxWindow(window:Pick<BlindBoxReservation,'startsAt'|'endsAt'>,effectiveAt:Date){
 ensure(effectiveAt<=window.startsAt&&window.startsAt<window.endsAt&&window.endsAt<=annualExpiry(effectiveAt),
  409,'BLIND_BOX_SERVICE_WINDOW','本次用车须在合同生效后12个月内完成，请调整首段档期');
}

export function buildBlindBoxInitialQuote(request:QuoteRequest,row:BlindBoxReservation,now:Date,disclosure:BlindBoxInitialDisclosure){
 ensure(row.customerId===request.customerId&&row.appId===request.appId&&row.poolVersionId===request.poolVersionId&&
  row.packageHash===request.packageHash&&row.segmentMonths===request.segmentMonths,
  409,'BLIND_BOX_RESERVATION_SOURCE','档期预留与申请来源不一致');
 ensure(row.status==='HELD'&&!row.orderId&&!row.allocationId&&now<row.expiresAt&&row.expiresAt<=row.startsAt&&row.startsAt<row.endsAt,
  409,'BLIND_BOX_RESERVATION_CLOSED','盲盒预留已截止或结束');
 checkInitialBlindBoxWindow(row,new Date(+row.expiresAt-1));
 const pack=parseBlindBoxPackageSnapshot(row.packageSnapshot);
 ensure(pack.snapshotHash===request.packageHash&&row.ruleVersionId===pack.ruleVersionId&&
  Number.isInteger(row.segmentMonths)&&row.segmentMonths>=pack.minimumSegmentMonths&&row.segmentMonths<=pack.validityMonths,
  409,'BLIND_BOX_PACKAGE_CHANGED','盲盒包版本已变化，请重新核对');
 const plan=drawPlan(pack,row.segmentMonths);
 const {orderTerms,...parties}=disclosure;
 if(plan.subscription){
  ensure(orderTerms?.totalMonths===row.segmentMonths&&+row.endsAt===+stockEnd(row.startsAt,pack.ruleVersionId,row.segmentMonths),
   409,'DRAW_TIER_MISMATCH','请核对订阅档位、首月档期和签署期限');
 }
 return {
  requestId:request.id,reservationId:row.id,reservationRevision:row.revision,poolVersionId:row.poolVersionId,
  packageHash:row.packageHash,packageKey:pack.packageKey,packageName:pack.name,ruleVersionId:pack.ruleVersionId,packageVersion:pack.version,
  segmentMonths:row.segmentMonths,startsAt:row.startsAt.toISOString(),endsAt:row.endsAt.toISOString(),expiresAt:row.expiresAt.toISOString(),
  monthlyFen:pack.monthlyFen,depositFen:pack.depositFen,...plan,
  minimumRentFen:pack.minimumRentFen,minimumMonths:pack.minimumMonths,
  kilometersPerMonth:pack.kilometersPerMonth,excessMileageFen:pack.excessMileageFen,
  documents:pack.documents,...parties,
  ...(pack.ruleVersionId===blindBoxR4RuleVersion||plan.subscription?{orderTerms:parseBlindBoxR4Terms(orderTerms,row.segmentMonths)}:{}),
 };
}
export type BlindBoxInitialQuote=ReturnType<typeof buildBlindBoxInitialQuote>;

export function blindBoxInitialBills(quote:BlindBoxInitialQuote){
 const dueDate=dateOnly(shanghaiDay(new Date(quote.expiresAt)));
 const flex=String(quote.ruleVersionId)===flexRule;
 const firstMonths=Array.from({length:initialMonths(quote,quote.segmentMonths)},(_,i)=>({
  type:'SUBSCRIPTION',sequence:i+1,amount:quote.monthlyFen,description:flex?'随机抽卡首月订阅费（预付 30 天）':`首段第${i+1}月盲盒订阅费（本段交付前全部付清）`,
 }));
 return [
  {type:'DEPOSIT',sequence:0,amount:quote.depositFen,description:flex?'随机抽卡履约保证金':'盲盒订阅保证金'},
  ...firstMonths,
 ].map(item=>({...item,dueDate,status:'DRAFT' as const}));
}

export function assertBlindBoxCandidatePricing(app:{blindBoxPackageSnapshot?:unknown},final:{
 acceptancePricing?:unknown;contractMode:string;monthlyFeeAmount:number;depositAmount:number;months:number;
 mileagePerMonthKm:number;excessMileagePriceAmount:number;startDate:Date;firstDueDate:Date;
 commercialTerms:unknown;commercialHash:string;
}){
 const pack=parseBlindBoxPackageSnapshot(app.blindBoxPackageSnapshot);
 const terms=final.commercialTerms as {blindBoxQuote?:BlindBoxInitialQuote}|null;
 const quote=terms?.blindBoxQuote;
 const expected=quote&&drawPlan(pack,quote.segmentMonths);
 ensure(quote&&expected&&
  (expected.subscription?quote.orderTerms?.totalMonths===quote.segmentMonths&&!!quote.subscription&&
   canonicalHash(expected.subscription)===canonicalHash(quote.subscription)&&
   +new Date(quote.endsAt)===+stockEnd(new Date(quote.startsAt),pack.ruleVersionId,quote.segmentMonths):!quote.subscription)&&
  quote.packageHash===pack.snapshotHash&&quote.packageVersion===pack.version&&quote.ruleVersionId===pack.ruleVersionId&&
  canonicalHash(quote)===final.commercialHash&&final.acceptancePricing==null&&final.contractMode==='ELECTRONIC'&&
  Number.isInteger(quote.segmentMonths)&&quote.segmentMonths>=pack.minimumSegmentMonths&&quote.segmentMonths<=pack.validityMonths&&
  quote.monthlyFen===pack.monthlyFen&&final.monthlyFeeAmount===pack.monthlyFen&&quote.depositFen===pack.depositFen&&final.depositAmount===pack.depositFen&&
  final.months===quote.segmentMonths&&quote.segmentRentFen===expected.segmentRentFen&&quote.totalFen===quote.segmentRentFen+pack.depositFen&&
  quote.packageKey===pack.packageKey&&quote.packageName===pack.name&&quote.minimumRentFen===pack.minimumRentFen&&
  quote.minimumMonths===pack.minimumMonths&&quote.validityMonths===expected.validityMonths&&canonicalHash(quote.documents)===canonicalHash(pack.documents)&&
  quote.kilometersPerMonth===pack.kilometersPerMonth&&quote.excessMileageFen===pack.excessMileageFen&&
  final.mileagePerMonthKm===pack.kilometersPerMonth&&final.excessMileagePriceAmount===pack.excessMileageFen&&
  Number.isFinite(+new Date(quote.startsAt))&&Number.isFinite(+new Date(quote.expiresAt))&&
  +final.startDate===+dateOnly(shanghaiDay(new Date(quote.startsAt)))&&+final.firstDueDate===+dateOnly(shanghaiDay(new Date(quote.expiresAt))),
  409,'BLIND_BOX_QUOTE_CHANGED','盲盒报价或费用来源变化，请重新核对');
}
