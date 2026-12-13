import {z} from 'zod';
import {ensure,fail} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {fixedRentMonthBounds,fixedRentRequest,measureFixedRent} from './fixed-rent-window';
import {historicalLuxuryWindow} from './simple-agreements';

const id=z.string().trim().min(1).max(128);
export const fixedRentPreviewRequest=fixedRentRequest.extend({agreementVersionId:id,vehicleId:id}).strict();
const errors:Record<string,string>={
 FIXED_RENT_EVENT_TIME:'投放或停供时刻有误。请按实际发生时间填写，尚未结束的时段不要填写结束时间。',
 FIXED_RENT_DEPLOYMENT_OVERLAP:'多次投放的实际时段不能重叠，请核对退出记录。',
 FIXED_RENT_SOURCE_REPEAT:'交接或停供记录编号重复，请逐项核对。',
};

// Preview only. No client-provided rate, agreement boundaries, clock or paid
// amount. Do not replace historical proof with today's mutable vehicle binding.
export async function fixedRentPreview(tx:any,ownerId:string,raw:unknown){
 const {vehicleId,agreementVersionId,...facts}=fixedRentPreviewRequest.parse(raw);
 const signed=await historicalLuxuryWindow(tx,agreementVersionId,vehicleId,ownerId);
 ensure(signed&&signed.term.mode==='FIXED_RENT',409,'FIXED_RENT_NOT_APPLICABLE','请选用已生效的逐车固定保底约定');
 const {term,startsAt,endsAt}=signed;
 const month=fixedRentMonthBounds(facts.month),through=Date.now();
 ensure(month.start<Math.min(through,+endsAt)&&month.end>+startsAt,409,'FIXED_RENT_OUTSIDE','所选自然月没有已发生的有效合作时段');
 const agreement={
  ownerId,agreementVersionId,vehicleId,agreementId:signed.agreementId,archiveVersionId:signed.archiveVersionId,
  signedSha256:signed.signedSha256,termHash:canonicalHash(term),number:term.number,version:term.version,
  startsAt:startsAt.toISOString(),endsAt:endsAt.toISOString(),vin:term.vin,plateNumber:term.plateNumber,
  taxBasis:term.taxBasis,statementDay:term.statementDay,paymentTerms:term.paymentTerms,
  invoiceTerms:term.invoiceTerms,suspensionTerms:term.suspensionTerms,
 };
 try{
  const calculation=measureFixedRent({...facts,startsAt:+startsAt,endsAt:+endsAt,through,
   monthlyAmountFen:term.monthlyAmountFen,partialDay:term.partialDay});
  const snapshot={agreement,calculation,facts};
  return {mode:'PREVIEW' as const,...snapshot,digest:canonicalHash(snapshot)};
 }catch(error){
  if(error instanceof RangeError&&Object.hasOwn(errors,error.message))fail(400,error.message,errors[error.message]);
  throw error;
 }
}
