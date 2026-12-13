export type Posting={id:string;startsAt:string;endsAt:string;exitRef:string};
export const kinds={REVIEW:'责任待核',SUPPLIER:'供方停供，按约扣减',PAYABLE:'其他情况，按约计付',VACANT:'车辆可供，排单空置'};
export type EventRow=Omit<Posting,'exitRef'>&{kind:keyof typeof kinds;reason:string;evidenceRef:string;noticeRef:string;decisionRef:string;restoredRef:string};
export type Inputs={month:string;deployments:Posting[];events:EventRow[]};
export type Identity={ownerId:string;agreementVersionId:string;vehicleId:string;vin:string};
export const deployment=():Posting=>({id:'',startsAt:'',endsAt:'',exitRef:''});
export const eventRow=():EventRow=>({id:'',startsAt:'',endsAt:'',kind:'REVIEW',reason:'',evidenceRef:'',noticeRef:'',decisionRef:'',restoredRef:''});
export function localMonth(now:number){
 return new Date(now+8*3600000).toISOString().slice(0,7);
}
export function exactTime(ms:number){
 const parts=[];
 for(const [n,unit] of [[86400000,'天'],[3600000,'小时'],[60000,'分'],[1000,'秒'],[1,'毫秒']] as const){
  if(ms>=n){parts.push(Math.floor(ms/n)+' '+unit);ms%=n;}
 }
 return parts.join(' ')||'0 天';
}
export function beijingTime(iso:string){
 return new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,-1).replace('T',' ').replace(/\.000$/,'');
}
export const yuan=(fen:number)=>'¥'+(fen/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const required=(value:string,label:string)=>{
 if(!value.trim())throw new Error('请填写'+label);
 return value.trim();
};
function time(local:string,label:string){
 const text=required(local,label);
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(text))throw new Error('请核对'+label);
 const iso=(text.length===16?text+':00':text)+'+08:00';
 if(!Number.isFinite(Date.parse(iso)))throw new Error('请核对'+label);
 return iso;
}
export function previewBody(identity:Identity,value:Inputs){
 const {agreementVersionId,vehicleId}=identity;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month))throw new Error('请选择对账月份');
 const ids=new Set<string>();
 function period(row:EventRow|Posting,label:string){
  const id=required(row.id,label+'编号');
  if(ids.has(id))throw new Error('编号重复，请核对'+label+'编号');
  ids.add(id);
  const startsAt=time(row.startsAt,label+'起始时间'),endsAt=row.endsAt?time(row.endsAt,label+'结束时间'):null;
  if(endsAt&&Date.parse(endsAt)<=Date.parse(startsAt))throw new Error(label+'的结束时间须晚于起始时间');
  return {id,startsAt,endsAt};
 }
 if(!value.deployments.length)throw new Error('请至少填写一笔实际投放记录');
 const deployments=value.deployments.map(row=>({...period(row,'投放交接'),
  ...(row.endsAt?{exitRef:required(row.exitRef,'实际退出交接编号')}:{})}));
 const events=value.events.map(row=>({...period(row,'停供或空置记录'),kind:row.kind,
  reason:required(row.reason,'事由'),evidenceRef:required(row.evidenceRef,'事实凭证'),
  ...(row.kind!=='VACANT'?{noticeRef:required(row.noticeRef,'通知到达凭证')}:{ }),
  ...(row.kind==='SUPPLIER'||row.kind==='PAYABLE'?{decisionRef:required(row.decisionRef,'责任认定依据')}:{ }),
  ...(row.kind!=='VACANT'&&row.endsAt?{restoredRef:required(row.restoredRef,'恢复凭证')}:{ })}));
 return {agreementVersionId,vehicleId,month:value.month,deployments,events};
}
type Facts=Pick<ReturnType<typeof previewBody>,'month'|'deployments'|'events'>;
export type Correction={id:string;revision:number;originalLineId:string;statementHash:string;previousFen:number;facts:Facts};
export function restoreInputs(facts:Facts):Inputs{
 const time=(iso:string)=>beijingTime(iso).replace(' ','T');
 const interval=(row:{startsAt:string;endsAt:string|null})=>({startsAt:time(row.startsAt),endsAt:row.endsAt?time(row.endsAt):''});
 return {
  month:facts.month,
  deployments:facts.deployments.map(d=>({...deployment(),...d,...interval(d)})),
  events:facts.events.map(e=>({...eventRow(),...e,...interval(e)})),
 };
}
export const reasons={AVAILABLE:'可供',VACANT:'空置计租',PAYABLE:'依约计付',SUPPLIER:'供方停供',CONFLICT:'依据冲突',REVIEW:'责任待核',PARTIAL_DAY:'部分日待核'};
export type Slice={day:string;startsAt:string;endsAt:string;state:'PAYABLE'|'SUSPENDED'|'REVIEW';reason:keyof typeof reasons;
 durationMs:number;sourceIds:string[];deploymentId:string};
export type Result={mode:'PREVIEW';digest:string;agreement:Identity&{startsAt:string;endsAt:string;plateNumber:string};
 calculation:{month:string;daysInMonth:number;through:string;completeMonth:boolean;monthlyAmountFen:number;
 ruleVersion:string;payableFen:number;payableMs:number;suspendedMs:number;reviewMs:number;vacantMs:number;
 coveredMs:number;reviewCeilingFen:number;slices:Slice[]}};
export function matchPreview(data:Result,scope:Identity,month:string,monthlyAmountFen:number){
 const a=data?.agreement,c=data?.calculation;
 if(data?.mode!=='PREVIEW'||c?.ruleVersion!=='C02_BEIJING_TIME_V1'||a?.vehicleId!==scope.vehicleId||
   a.vin!==scope.vin||a.agreementVersionId!==scope.agreementVersionId||a.ownerId!==scope.ownerId||
   c.month!==month||c.monthlyAmountFen!==monthlyAmountFen||!Number.isSafeInteger(c.payableFen)||
   c.payableFen<0||c.payableFen>monthlyAmountFen||c.payableMs+c.suspendedMs+c.reviewMs!==c.coveredMs||
   !Array.isArray(c.slices)||!/^[a-f0-9]{64}$/.test(data.digest))throw new Error('试算结果归属或金额已变化，请刷新协议后重试');
 return data;
}
