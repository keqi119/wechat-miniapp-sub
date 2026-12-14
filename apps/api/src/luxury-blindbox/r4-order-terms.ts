import {flexRule,flexTerms} from './flex-policy';
import {blindBoxR5Texts} from './draw-release';
import {z} from 'zod';
import {ensure} from '../common/errors';
import type {ArchiveParty} from '../offline-documents/parties';

const text=z.string().trim().min(1).max(200).regex(/^[^【】{}\r\n\x00]+$/);
export const blindBoxR4TermsSchema=z.object({
 customerAddress:text,handoverLocation:text,platformContact:text,payee:text,collectionAgent:text,refundPayer:text,
 refundAgent:text,channel:text,authorityReference:text,totalMonths:z.number().int().min(3).max(12),
}).strict();
export type BlindBoxR4Terms=z.infer<typeof blindBoxR4TermsSchema>;
export function parseBlindBoxR4Terms(value:unknown,segmentMonths:number){
 const parsed=blindBoxR4TermsSchema.safeParse(value);
 ensure(parsed.success&&parsed.data.totalMonths>=segmentMonths,409,'BLIND_BOX_R4_ORDER_TERMS','请核对逐单联系信息、交付地点、收退款依据及总可用时长');
 return parsed.data;
}
export type BlindBoxR4PrintFacts={
 terms:BlindBoxR4Terms;orderId:string;ruleVersionId:string;poolVersionId:string;packageName:string;packageVersion:number;
 depositFen:number;segmentRentFen:number;segmentMonths:number;kilometersPerMonth:number;startsAt:string;expiresAt:string;
 ownerAddress:string;ownerContact:string;
};
const beijing=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hourCycle:'h23'});
export function fillBlindBoxSubscription(body:string,facts:BlindBoxR4PrintFacts|undefined,number:string,parties:ArchiveParty[]){
 ensure(facts,409,'BLIND_BOX_R4_ORDER_TERMS','待签合同缺少订单冻结的逐单参数');
 const owner=parties.find(p=>p.role==='OWNER'),customer=parties.find(p=>p.role==='CUSTOMER');
 const t=parseBlindBoxR4Terms(facts.terms,facts.segmentMonths);
 const money=(fen:number)=>(fen/100).toFixed(2);
 const flex=facts.ruleVersionId===flexRule?flexTerms(facts.segmentMonths):null;
 if(flex){
  ensure(t.totalMonths===flex.subscriptionMonths&&body===blindBoxR5Texts.subscription.content&&
   Number.isSafeInteger(facts.segmentRentFen)&&facts.segmentRentFen>0&&facts.depositFen===facts.segmentRentFen*2,
   409,'DRAW_ORDER_TERMS','抽卡档位、首期费用或主合同版本与订单不一致');
 }
 const fields:Record<string,(string|undefined)[]>={
  '订单与版本':[facts.orderId,number,facts.ruleVersionId,facts.poolVersionId+' · 第 '+facts.packageVersion+' 版',facts.packageName],
  '甲方信息与权利声明':[owner?.name,owner?.subjectType==='INDIVIDUAL'?'个人出租方（证件见当事人信息）':owner?.creditCode,facts.ownerAddress,facts.ownerContact],
  '乙方与驾驶人':[customer?.name,customer?.identityNumber,t.customerAddress,customer?.phone,customer?.name],
  '丙方及收退款':[t.platformContact,t.payee,t.collectionAgent,t.refundPayer,t.refundAgent,t.channel],
  ...(flex?{
   '所选套餐与固定款项':[facts.packageName,money(facts.segmentRentFen),money(facts.depositFen)],
   '订阅档位与使用有效期':[flex.subscriptionMonths+'个月档',flex.entitlementDays+'日',flex.validityMonths+'个日历月'],
   '签约应付款':[money(facts.segmentRentFen),money(facts.depositFen),'无',money(facts.segmentRentFen+facts.depositFen),
    t.channel+'，待收，按后续实际支付流水分项登记'],
   '里程与使用范围':[String(facts.kilometersPerMonth),'无','上海市内，跨城须另行获准'],
   '首次交付与附件':[beijing.format(new Date(facts.startsAt))+'（北京时间）',t.handoverLocation,'本合同所附冻结车型及年款范围',facts.ruleVersionId],
  }:{
   '所选订阅包':[facts.packageName,money(facts.depositFen)],
   '期限与时长':['三方实际签署完成时，以签署存证为准','自实际生效时点起满12个月',String(t.totalMonths),String(facts.segmentMonths)],
   '首段款项':[money(facts.segmentRentFen),money(facts.depositFen),'本次报价无其他费用',beijing.format(new Date(facts.expiresAt))+'（北京时间）','待收，按本单后续实际支付流水分项登记'],
   '里程与使用范围':[facts.kilometersPerMonth+' 公里/服务月','无','上海市内；跨城须另行获准'],
   '交付承诺与规则':[beijing.format(new Date(facts.startsAt))+'（北京时间）',t.handoverLocation,'本合同所附冻结车型及年款范围',facts.ruleVersionId],
  }),
 };
 const pending=new Set(Object.keys(fields));
 const result=body.split('\n').map(line=>{
  if(!line.includes('【'))return line;
  const label=line.split(' ｜ ')[0],values=fields[label];
  ensure(pending.delete(label)&&values?.length===line.match(/【[^】]*】/g)?.length&&values.every(v=>typeof v==='string'&&v.trim()),
   409,'BLIND_BOX_R4_ORDER_TERMS','合同逐单参数与审定正文栏位不一致：'+label);
  let i=0;
  return line.replace(/【[^】]*】/g,()=>values[i++]!);
 }).join('\n');
 ensure(!pending.size&&!/[【】]/.test(result),409,'BLIND_BOX_R4_ORDER_TERMS','合同逐单参数未完整填入');
 return result;
}
