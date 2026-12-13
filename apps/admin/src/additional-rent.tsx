import {beijingTime,yuan} from './partner-fixed-rent-model';
import {RentDraft,validPosting,type Posting} from './rent-draft';
import {RentRead,type IdentityWithRate,type Focus} from './service-rent';

type Detail={cashFen:number;depositFen:number;billId:string;sourceHash:string;receivedFen:number;reductionFen:number;
 serviceFen:number;transportFen:number;basisFen:number;partnerReductionFen:number;partnerFen:number;platformFen:number;
 minutes:number|null;intervals:{from:string;to:string}[]};
const reasons={
 REVIEW:'交接已经完成，租金结算待核。请在复核完成后重新试算。',
 FUNDS:'收款待核。请检查原付款、保证金实际核销和退款凭证。',
 AGREEMENT:'签署附件另有尾差约定，请按原件核定。',
 NONE:'本次没有计费的留用时段。轮换超期费用不计分成。',
};
type Data={kind:'DESIGNATION'|'RETENTION'}&({state:'READY';line:Detail;posting?:Posting}|{state:keyof typeof reasons;line?:never});
type Result=IdentityWithRate&{orderId:string;assignmentId:string;driveHash:string;result:Data};
type Drive=Focus&{source:string;deliveredAt:string;returnedAt:string};
const cents=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
function validated(r:Result,i:IdentityWithRate,f:Drive){
 const err=new Error('归集依据或实车归属有变化，请重新查询交接。');
 if(!r||r.orderId!==f.orderId||r.assignmentId!==f.assignmentId||r.agreementVersionId!==i.agreementVersionId||
  r.ownerId!==i.ownerId||r.vehicleId!==i.vehicleId||r.vin!==i.vin||r.partnerRateBps!==i.partnerRateBps||
  r.driveHash!==f.digest||!cents(r.partnerRateBps)||r.partnerRateBps>10000||
  !r.result||r.result.kind!==(f.source==='DESIGNATED'?'DESIGNATION':'RETENTION'))throw err;
 const d=r.result;
 if(d.state!=='READY'){
  if(!Object.hasOwn(reasons,d.state)||d.line!==undefined||'posting' in d)throw err;
  return d;
 }
 const l=d.line;
 const share=(amount:number)=>Math.floor((amount*i.partnerRateBps+5000)/10000);
 if((d.posting!==undefined&&!validPosting(d.posting))||!l||!l.billId||!(/^[a-f0-9]{64}$/).test(l.sourceHash)||
  ![l.receivedFen,l.cashFen,l.depositFen,l.reductionFen,l.serviceFen,l.transportFen,l.basisFen,l.partnerFen,
   l.platformFen,l.partnerReductionFen].every(cents)||l.receivedFen<=0||
  l.cashFen+l.depositFen!==l.receivedFen+l.serviceFen+l.transportFen||l.receivedFen-l.reductionFen!==l.basisFen||
  l.partnerFen+l.platformFen!==l.basisFen||l.partnerFen!==share(l.basisFen)||
  l.partnerReductionFen!==share(l.receivedFen)-l.partnerFen||!Array.isArray(l.intervals)||!l.intervals.length)throw err;
 const start=Date.parse(f.deliveredAt),end=Date.parse(f.returnedAt);
 if(d.kind==='DESIGNATION'){
  if(l.depositFen||l.minutes!==null||l.intervals.length!==1||Date.parse(l.intervals[0].from)!==start||
   Date.parse(l.intervals[0].to)!==end)throw err;
 }else{
  let prior=start+720*3600000,ms=0;
  for(const t of l.intervals){
   const a=Date.parse(t.from),b=Date.parse(t.to);
   if(!(a>=prior&&b>a&&b<=end))throw err;
   prior=b;ms+=b-a;
  }
  if(l.reductionFen||l.serviceFen||l.transportFen||l.minutes!==ms/60000||l.receivedFen!==Math.round(ms*99900/86400000))throw err;
 }
 return d;
}
function Preview({data,identity,focus}:{data:Data;identity:IdentityWithRate;focus:Drive}){
 const {ownerId,vehicleId,agreementVersionId,partnerRateBps:rate}=identity;
 const retained=data.kind==='RETENTION',title=retained?'原车留用':'付费指定';
 if(data.state!=='READY')return <article className="service-month">
  <div className="service-title"><strong>{title}</strong></div>
  <p className="rent-warning">{reasons[data.state]}</p>
 </article>;
 const l=data.line;
 return <article className="service-month">
  <div className="service-title"><strong>{title} · 租金归集</strong><span>账单　{l.billId}</span></div>
  <div className="service-figures">
   <div><span>本车分成试算 · {rate/100}%</span><strong>{yuan(l.partnerFen)}</strong></div>
   <div><span>本车归集基数</span><strong>{yuan(l.basisFen)}</strong></div>
   {retained?<div><span>实际留用</span><strong>{l.minutes} 分钟</strong></div>:
    <div><span>应冲减分成</span><strong>{yuan(l.partnerReductionFen)}</strong></div>}
  </div>
  <div className="rent-charges">
   {(retained?[['实收租金',l.cashFen],['保证金核销',l.depositFen]]:
    [['原账单实收',l.cashFen],['指定租金',l.receivedFen],['租金冲减',l.reductionFen],
     ['服务费',l.serviceFen],['运输费',l.transportFen]]).map(([label,value])=><div key={label}>
      <span>{label}{(label==='服务费'||label==='运输费')&&<small>不计分成</small>}</span>
      <strong>{yuan(Number(value))}</strong>
     </div>)}
  </div>
  {l.intervals.map((w,j)=><div className="service-period" key={w.from}>
   <strong>{retained?'留用时段'+(l.intervals.length>1?' '+(j+1):''):'指定车履约'}</strong>
   <span>{beijingTime(w.from)} 至 {beijingTime(w.to)}</span>
  </div>)}
  <footer>{retained?'仅按事前确认的留用期间和实际用车分钟计租。轮换超期费用不计分成。':
   '按已核定的租金净额试算。已计入的冲减在退款到账后不再重复扣减。'}试算不产生付款。</footer>
  {data.posting&&<RentDraft posting={data.posting} ownerId={ownerId} amount={l.partnerFen}
   item={{vehicleId,agreementVersionId,assignmentId:focus.assignmentId,kind:data.kind,sourceHash:l.sourceHash}}/>}
 </article>;
}
export function AdditionalRent({identity,focus}:{identity:IdentityWithRate;focus:Drive}){
 return <RentRead<Result,Data> key={JSON.stringify([identity,focus])} identity={identity} focus={focus} path="additional-rent" label="附加租金试算"
  action={focus.source==='DRAW'?'试算留用租金':'试算指定租金'} validate={response=>validated(response,identity,focus)}
  render={data=><Preview data={data} identity={identity} focus={focus}/>}/>;
}
