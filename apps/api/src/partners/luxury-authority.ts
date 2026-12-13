import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {prepaidMonthMs} from '../luxury-subscription/monthly-policy';
import {shanghaiDay} from '../usage/rules';
import {lockFinanceOwner} from './revenue-types';
import {snapshotRevenueRule} from './revenue-rules';
import {readLuxuryAgreementSnapshot,requireFrozenSimpleAgreement} from './simple-agreements';
import type {TermRange} from './luxury-terms';

type Dates={startDate:string;endDate:string};
type Period={startsAt:Date;endsAt:Date};
const valid=(ok:unknown):void=>ensure(!!ok,409,'LUXURY_AGREEMENT_CHANGED','实际车辆、授权期间或已签合作约定发生变化，请重新核对');
export function actualLuxuryPeriod(startsAt:Date,segment:{remainingMs:number;validUntil:string|null}):Period{
 const {remainingMs,validUntil}=segment;
 const endsAt=new Date(Math.min(+startsAt+remainingMs,validUntil===null?Infinity:Date.parse(validUntil)));
 valid(Number.isSafeInteger(remainingMs)&&remainingMs>0&&startsAt<endsAt);
 return {startsAt,endsAt};
}
export function plannedMonthlyPeriod(startDate:string,months:number){
 valid(Number.isInteger(months)&&months>0&&months<=12);
 return actualLuxuryPeriod(new Date(startDate+'T00:00:00+08:00'),{remainingMs:months*prepaidMonthMs,validUntil:null});
}
export function dateSpan({startsAt,endsAt}:Period):Dates{
 valid(startsAt<endsAt);
 return {startDate:shanghaiDay(startsAt),endDate:shanghaiDay(new Date(+endsAt-1))};
}
export function preciseAuthority(dates:Dates,period:Period){
 const span=dateSpan(period);
 valid(dates.startDate===span.startDate&&dates.endDate===span.endDate);
 return period;
}
export function luxuryTermMatches(a:any,b:any){
 if(!a?.luxuryTerm&&!b?.luxuryTerm)return true;
 return !!a?.luxuryTerm&&!!b?.luxuryTerm&&canonicalHash(a.luxuryTerm)===canonicalHash(b.luxuryTerm);
}
export function agreedPeriod(lessor:any):TermRange{
 const frozen=lessor.authorityPeriod;
 if(!frozen)return lessor.leaseRange;
 valid(lessor.luxuryTerm&&typeof frozen.startsAt==='string'&&typeof frozen.endsAt==='string');
 return preciseAuthority(lessor.leaseRange,{startsAt:new Date(frozen.startsAt),endsAt:new Date(frozen.endsAt)});
}
export function periodFacts(period:Period){
 valid(period.startsAt<period.endsAt);
 return {startsAt:period.startsAt.toISOString(),endsAt:period.endsAt.toISOString()};
}

// Use only inside luxury booking, signing and delivery. Old agreements keep their
// original frozen identity. C02 has an explicit mode and a null revenue rate.
async function currentLuxurySource(tx:any,vehicleId:string,ownerId:string,lessor:any,range:TermRange){
 const [source,binding]=await Promise.all([readLuxuryAgreementSnapshot(tx,vehicleId,range),
  tx.partnerAgreementVehicle.findUnique({where:{vehicleId}})]);
 ensure(source?.luxuryTerm&&source.ownerId===ownerId&&source.vehicleId===vehicleId&&
  lessor.version===4&&lessor.mode==='SIMPLE_AGREEMENT'&&lessor.executionMode==='ELECTRONIC'&&
  lessor.vehicleId===vehicleId&&lessor.ownerId===ownerId&&lessor.agreementId===source.agreementId&&
  lessor.agreementVersionId===source.agreementVersionId&&lessor.agreementHash===source.contentHash&&
  binding?.revision===lessor.bindingRevision&&lessor.partnerRateBps===source.partnerRateBps&&luxuryTermMatches(source,lessor),
  409,'LUXURY_AGREEMENT_CHANGED','当前车辆的签署版本、绑定或授权时段与本单不一致');
 return source;
}
export async function snapshotLuxuryRevenueRule(tx:any,ownerId:string,vehicleId:string,range:Dates,lessor:any){
 if(!lessor.luxuryTerm)return snapshotRevenueRule(tx,ownerId,vehicleId,range.startDate,range.endDate);
 await lockFinanceOwner(tx,ownerId);
 valid(range.startDate===lessor.leaseRange.startDate&&range.endDate===lessor.leaseRange.endDate);
 return currentLuxurySource(tx,vehicleId,ownerId,lessor,agreedPeriod(lessor));
}
export async function requireFrozenLuxuryAgreement(tx:any,vehicleId:string,lessor:any,revenue:any,range:TermRange){
 if(!lessor?.luxuryTerm&&!revenue?.luxuryTerm)
  return requireFrozenSimpleAgreement(tx,vehicleId,lessor,revenue,'startsAt' in range?dateSpan(range):range);
 const period=agreedPeriod(lessor);
 // Delivery is checked against actual timestamps. Signing must also match the frozen calendar.
 if('startDate' in range)valid(range.startDate===lessor.leaseRange.startDate&&range.endDate===lessor.leaseRange.endDate);
 const source=await currentLuxurySource(tx,vehicleId,lessor.ownerId,lessor,'startsAt' in range?range:period);
 valid(revenue?.mode===source.mode&&revenue.ownerId===source.ownerId&&revenue.vehicleId===vehicleId&&
  revenue.agreementId===source.agreementId&&revenue.agreementVersionId===source.agreementVersionId&&
  revenue.versionId===source.versionId&&revenue.contentHash===source.contentHash&&
  revenue.partnerRateBps===source.partnerRateBps&&luxuryTermMatches(source,revenue));
 return tx.partnerAgreementVersion.findUniqueOrThrow({where:{id:source.agreementVersionId}});
}
