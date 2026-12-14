import {yuan} from './partner-fixed-rent-model';
import {RentDraft,validPosting,type Posting} from './rent-draft';
import {RentRead,type IdentityWithRate,type Focus} from './service-rent';

const reasons={
 REVIEW:'交还费用待核。请先完成提前还车或变更核定，再重新试算。',
 EXCLUDED:'原签约定不参与场景补差分成。',
 PROVIDER:'供方安排的替换不计客户场景补差。',
 MANUAL:'请核对原签附件中的分成范围和尾差规则，按约定人工核定。',
 FUNDS:'收款或退款记录待核。请核对原账单、实收和已确认的冲减。',
 ZERO:'本次换用无补差，服务费及运输费不参与分成。',
};
type Line={kind:'SCENE'|'EXTENSION';billId:string;quoteId:string;quoteHash:string;sourceHash:string;days:number;
 chargedDays:number;dailyUpgradeFen:number;grossFen:number;serviceFen:number;transportFen:number;adjustedTransportFen:number;
 totalReductionFen:number;upgradeFen:number;reductionFen:number;basisFen:number;partnerFen:number;platformFen:number;posting:Posting};
type Data={state:'READY';lines:Line[]}|{state:keyof typeof reasons};
type Result=IdentityWithRate&{orderId:string;assignmentId:string;driveHash:string;result:Data};
const hash=(s:string)=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const cents=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
function validated(r:Result,i:IdentityWithRate,f:Focus){
 const err=new Error('补差归集依据有变化，请重新查询交接。');
 if(!r||f.source!=='SCENE'||r.orderId!==f.orderId||r.assignmentId!==f.assignmentId||r.driveHash!==f.digest||
  r.agreementVersionId!==i.agreementVersionId||r.ownerId!==i.ownerId||r.vehicleId!==i.vehicleId||
  r.vin!==i.vin||r.partnerRateBps!==i.partnerRateBps||!cents(r.partnerRateBps)||r.partnerRateBps>10000||!r.result)throw err;
 const d=r.result;
 if(d.state!=='READY'){
  if(!Object.hasOwn(reasons,d.state)||Object.keys(d).length!==1)throw err;
  return d;
 }
 if(!Array.isArray(d.lines)||!d.lines.length||d.lines.length>12)throw err;
 let days=0;
 const seen=new Set<string>();
 for(const [n,l] of d.lines.entries()){
  if(!l||l.kind!==(n===0?'SCENE':'EXTENSION')||!l.billId||!l.quoteId||!hash(l.quoteHash)||!hash(l.sourceHash)||
   [l.billId,l.quoteId,l.sourceHash].some(k=>seen.has(k))||!validPosting(l.posting)||
   ![l.grossFen,l.serviceFen,l.transportFen,l.adjustedTransportFen,l.upgradeFen,l.dailyUpgradeFen,l.reductionFen,
    l.totalReductionFen,l.basisFen,l.partnerFen,l.platformFen,l.days,l.chargedDays].every(cents)||
   l.days<l.chargedDays||l.chargedDays<(n?1:3)||(days+=l.days)>14||l.dailyUpgradeFen!==d.lines[0].dailyUpgradeFen||
   !l.basisFen||l.upgradeFen!==l.days*l.dailyUpgradeFen||l.basisFen!==l.chargedDays*l.dailyUpgradeFen||
   l.serviceFen!==(n?0:80000)||(n&&(l.transportFen||l.totalReductionFen||d.lines[0].totalReductionFen))||
   l.transportFen<l.adjustedTransportFen||l.grossFen!==l.upgradeFen+l.serviceFen+l.transportFen||
   l.totalReductionFen!==l.reductionFen+l.transportFen-l.adjustedTransportFen||l.upgradeFen-l.reductionFen!==l.basisFen||
   l.partnerFen+l.platformFen!==l.basisFen||l.partnerFen!==Math.floor((l.basisFen*i.partnerRateBps+5000)/10000))throw err;
  seen.add(l.billId);seen.add(l.quoteId);seen.add(l.sourceHash);
 }
 return d;
}

function Preview({data,identity,focus}:{data:Data;identity:IdentityWithRate;focus:Focus}){
 const {ownerId,vehicleId,agreementVersionId,partnerRateBps:rate}=identity;
 if(data.state!=='READY')return <article className="service-month">
  <div className="service-title"><strong>场景补差</strong></div>
  <p className="rent-warning">{reasons[data.state]}</p>
 </article>;
 return <>{data.lines.map((l,n)=><article className="service-month" key={l.billId}>
  <div className="service-title"><strong>{n?'签约延期 '+n:'原预约'} · 场景补差</strong><span>账单　{l.billId}</span></div>
  <div className="service-calendar">
   <strong>{yuan(l.dailyUpgradeFen)} / 天 × {l.chargedDays} 天</strong>
   {l.days!==l.chargedDays&&<span>原订 {l.days} 天</span>}
   <span>{'month' in l.posting?'收款月 '+l.posting.month:l.posting.state==='CLAIMED'?'已制单':'收款月份待核'}</span>
  </div>
  <div className="service-figures">
   <div><span>本车分成试算 · {rate/100}%</span><strong>{yuan(l.partnerFen)}</strong></div>
   <div><span>补差净额</span><strong>{yuan(l.basisFen)}</strong></div>
   <div><span>平台分成</span><strong>{yuan(l.platformFen)}</strong></div>
  </div>
  {!n&&<div className="rent-charges">
   <div><span>原账单总额</span><strong>{yuan(l.grossFen)}</strong></div>
   <div><span>原订补差</span><strong>{yuan(l.upgradeFen)}</strong></div>
   <div><span>补差冲减</span><strong>{yuan(l.reductionFen)}</strong></div>
   <div><span>服务费<small>不计分成</small></span><strong>{yuan(l.serviceFen)}</strong></div>
   <div><span>运输费净额<small>不计分成</small></span><strong>{yuan(l.adjustedTransportFen)}</strong></div>
   <div><span>运输费冲减</span><strong>{yuan(l.transportFen-l.adjustedTransportFen)}</strong></div>
  </div>}
  <footer>{n?'延期按独立签署的补差账单核算。':l.totalReductionFen?'已扣除核定冲减，退款到账后不再重复扣减。':'仅按本车原签约定计算补差分成。'}试算不产生付款。</footer>
  <RentDraft posting={l.posting} ownerId={ownerId} amount={l.partnerFen}
   item={{vehicleId,agreementVersionId,assignmentId:focus.assignmentId,quoteId:l.quoteId,sourceHash:l.sourceHash,sceneKind:l.kind}}/>
 </article>)}</>;
}
export function SceneRent({identity,focus}:{identity:IdentityWithRate;focus:Focus}){
 return <RentRead<Result,Data> key={JSON.stringify([identity,focus])} identity={identity} focus={focus} path="scene-rent"
  label="场景补差试算" action="试算场景补差" validate={response=>validated(response,identity,focus)}
  render={data=><Preview data={data} identity={identity} focus={focus}/>}/>;
}
