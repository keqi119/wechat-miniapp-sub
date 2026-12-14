import type {PartnerSettlementLine} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';

// The signed source contains all cash movements, archive references and other parties.
// Decode it on the server and construct the partner's view field by field.
const ref=z.string().min(1).max(128).regex(/^[^\u0000-\u001f]+$/);
const fen=z.number().int().nonnegative(),rate=z.number().int().min(0).max(10000);
const month=z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
const instant=z.iso.datetime({offset:true});
const period=z.object({from:instant,to:instant});
const source=z.object({
 preview:z.object({agreement:z.object({ownerId:ref,number:ref,version:ref,statementDay:z.number().int().min(1).max(31),
  vehicleId:ref,agreementVersionId:ref,plateNumber:ref,partnerRateBps:rate.optional()})}),
 adjustment:z.object({sequence:z.number().int().positive(),kind:z.enum(['C02_ADJUSTMENT_V1','C03_DESIGNATION_V1']),
  previousFen:fen,updatedFen:fen,deltaFen:z.number().int(),previousBasisFen:fen.optional(),updatedBasisFen:fen.optional(),
  basisDeltaFen:z.number().int().optional()}).optional()
});
const base=z.object({preview:z.object({postedMonth:month,month:z.object({state:z.literal('READY'),month:z.number().int().positive(),
 basisFen:fen,partnerFen:fen,lines:z.array(period.extend({durationMs:fen,basisFen:fen,partnerFen:fen,
  mode:z.literal('REVENUE_SHARE'),ownerId:ref,vehicleId:ref,agreementVersionId:ref,partnerRateBps:rate})).nonempty()})})});
const sceneItem=z.object({preview:z.object({postedMonth:month,scheduled:period,actual:period,
 scene:z.object({kind:z.enum(['SCENE','EXTENSION']),days:z.number().int().min(1).max(14),
  chargedDays:z.number().int().min(1).max(14),dailyUpgradeFen:fen.positive(),basisFen:fen.positive(),reductionFen:fen,
  partnerFen:fen,platformFen:fen,serviceFen:fen,transportFen:fen})})});
const extra=z.object({preview:z.object({postedMonth:month,kind:z.enum(['DESIGNATION','RETENTION']),
 additional:z.object({basisFen:fen,partnerFen:fen,minutes:z.number().positive().nullable(),intervals:z.array(period).nonempty()})})});
const fixed=z.object({preview:z.object({calculation:z.object({month,completeMonth:z.literal(true),monthlyAmountFen:fen,
 daysInMonth:z.number().int().min(28).max(31),payableMs:fen,suspendedMs:fen,reviewMs:fen,vacantMs:fen,
 payableFen:fen,reviewCeilingFen:fen})})});
const balanceSchema=z.object({lineId:ref,totalFen:fen,paidFen:fen,offsetFen:fen,unpaidFen:fen,dueOn:z.iso.date().nullable()});
function check(ok:unknown):asserts ok {
 ensure(ok,409,'C04_PORTAL_SOURCE','已确认的逐车结算明细不一致，请联系平台核对');
}
function decode<T extends z.ZodType>(schema:T,value:unknown):z.output<T>{
 const result=schema.safeParse(value);
 check(result.success);
 return result.data;
}
function duration(parts:z.infer<typeof period>[]){
 let end=-Infinity,total=0;
 for(const p of parts){
  const start=Date.parse(p.from);
  check(start>=end&&Date.parse(p.to)>start);
  end=Date.parse(p.to);
  total+=end-start;
 }
 return total;
}

export function partnerStatementLine(ownerId:string,line:PartnerSettlementLine,balance?:z.infer<typeof balanceSchema>){
 const {id,category,sourceType,sourceSnapshot,payableAmount,sourceShareAmount}=line;
 const {preview:{agreement:a},adjustment:c}=decode(source,sourceSnapshot);
 check(line.ownerId===ownerId&&a.ownerId===ownerId&&Number.isSafeInteger(payableAmount));
 const info={plateNumber:a.plateNumber,agreementNumber:a.number,agreementVersion:a.version,statementDay:a.statementDay};
 const money=balance&&decode(balanceSchema,balance);
 check(!money||(money.lineId===id&&money.totalFen===payableAmount&&money.paidFen+money.offsetFen+money.unpaidFen===payableAmount));
 const amounts=money?{balance:{paidFen:money.paidFen,offsetFen:money.offsetFen,unpaidFen:money.unpaidFen,dueOn:money.dueOn}}:{};
 check(Boolean(c)===(category==='ADJUSTMENT')&&(!c||c.updatedFen-c.previousFen===c.deltaFen&&c.deltaFen===payableAmount));
 const change=c?{sequence:c.sequence,previousFen:c.previousFen,updatedFen:c.updatedFen}:{};
 function result<T extends object>(label:string,detail:T){
  return {id,category,payableAmount,explanation:a.plateNumber+' · '+label,summary:{...info,...amounts,...change,...detail}};
 }
 if(sourceType==='C02_FIXED'){
  const {preview:{calculation:f}}=decode(fixed,sourceSnapshot);
  check(sourceShareAmount===0&&f.vacantMs<=f.payableMs&&f.payableMs+f.suspendedMs+f.reviewMs<=f.daysInMonth*86400000);
  check(c?c.kind==='C02_ADJUSTMENT_V1'&&f.payableFen===c.updatedFen:category==='FIXED_RENT'&&f.payableFen===payableAmount);
  return result(c?'固定保底更正':'固定保底',{kind:c?'FIXED_ADJUSTMENT':'FIXED',month:f.month,monthlyAmountFen:f.monthlyAmountFen,
   daysInMonth:f.daysInMonth,payableMs:f.payableMs,suspendedMs:f.suspendedMs,reviewMs:f.reviewMs,
   vacantMs:f.vacantMs,reviewCeilingFen:f.reviewCeilingFen});
 }
 const rateBps=a.partnerRateBps;
 check(rateBps!==undefined);
 if(sourceType==='C03_BASE'){
  const {preview:{month:m,postedMonth}}=decode(base,sourceSnapshot);
  check(!c&&category==='REVENUE'&&m.basisFen===sourceShareAmount&&m.partnerFen===payableAmount);
  let basis=0,partner=0;
  duration(m.lines);
  const periods=m.lines.map(p=>{
   check(p.ownerId===ownerId&&p.vehicleId===a.vehicleId&&p.agreementVersionId===a.agreementVersionId&&
    p.partnerRateBps===rateBps&&p.partnerFen<=p.basisFen&&Date.parse(p.to)-Date.parse(p.from)===p.durationMs);
   basis+=p.basisFen;partner+=p.partnerFen;
   return {from:p.from,to:p.to,basisFen:p.basisFen,partnerFen:p.partnerFen};
  });
  check(m.basisFen===basis&&m.partnerFen===partner);
  return result('基础月租',{kind:'BASE',rateBps,postedMonth,serviceMonth:m.month,basisFen:basis,periods});
 }
 if(sourceType==='C03_SCENE'){
  const {preview:{scene:s,scheduled,actual,postedMonth}}=decode(sceneItem,sourceSnapshot);
  const {kind,days,chargedDays,dailyUpgradeFen,basisFen,reductionFen}=s;
  check(!c&&category==='REVENUE'&&sourceShareAmount===basisFen&&payableAmount===s.partnerFen&&
   basisFen===s.partnerFen+s.platformFen&&Math.floor((basisFen*rateBps+5000)/10000)===payableAmount&&
   days>=chargedDays&&chargedDays*dailyUpgradeFen===basisFen&&reductionFen===(days-chargedDays)*dailyUpgradeFen&&
   duration([scheduled])===days*86400000&&duration([actual])>0&&
   (kind==='SCENE'?chargedDays>=3&&s.serviceFen===80000:!reductionFen&&!s.serviceFen&&!s.transportFen));
  return result(kind==='SCENE'?'主驾场景补差':'签约延期补差',{kind,rateBps,postedMonth,days,chargedDays,dailyUpgradeFen,
   basisFen,reductionFen,scheduled,periods:[actual]});
 }
 const {preview:{additional:v,kind,postedMonth}}=decode(extra,sourceSnapshot);
 const elapsed=duration(v.intervals);
 check(v.partnerFen<=v.basisFen&&(kind==='RETENTION'?v.minutes===elapsed/60000:v.minutes===null&&v.intervals.length===1));
 const shared={rateBps,postedMonth,basisFen:v.basisFen,periods:v.intervals.map(p=>({from:p.from,to:p.to}))};
 if(c){
  check(sourceType==='C03_ADJUSTMENT'&&kind==='DESIGNATION'&&c.kind==='C03_DESIGNATION_V1'&&
   c.updatedFen===v.partnerFen&&c.updatedBasisFen===v.basisFen&&c.previousBasisFen!==undefined&&
   c.updatedBasisFen-c.previousBasisFen===c.basisDeltaFen&&sourceShareAmount===c.basisDeltaFen&&sourceShareAmount<0&&payableAmount<=0);
  return result('指定租金调整',{...shared,kind:'DESIGNATION_ADJUSTMENT',previousBasisFen:c.previousBasisFen,updatedBasisFen:c.updatedBasisFen});
 }
 check(sourceType==='C03_ADDITIONAL'&&category==='REVENUE'&&payableAmount===v.partnerFen&&sourceShareAmount===v.basisFen);
 return result(kind==='RETENTION'?'原车留用':'指定换用',{...shared,kind,...(v.minutes===null?{}:{minutes:v.minutes})});
}
