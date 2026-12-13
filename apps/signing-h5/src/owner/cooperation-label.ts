export interface PerVehicleTerm {
 mode:'FIXED_RENT'|'REVENUE_SHARE';
 number:string;version:string;startsAt:string;endsAt:string;monthlyAmountFen?:number;
}
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
export function termDates(term:PerVehicleTerm){
 const start=Date.parse(term.startsAt),end=Date.parse(term.endsAt);
 return start<end?date.format(start)+' 至 '+date.format(end)+' 前':'待核对';
}

export function cooperationLabel({partnerRateBps:rate,luxuryTerm:term}:{partnerRateBps:number|null;luxuryTerm?:PerVehicleTerm}){
 if(term?.mode==='FIXED_RENT'){
  const fen=term.monthlyAmountFen;
  return {title:'固定保底租金',text:rate===null&&typeof fen==='number'&&Number.isSafeInteger(fen)&&fen>0?
   '¥'+Math.floor(fen/100).toLocaleString('en-US')+'.'+String(fen%100).padStart(2,'0')+' / 自然月':'待核对'};
 }
 const allowed=!term||term.mode==='REVENUE_SHARE'&&term.monthlyAmountFen===undefined;
 return {title:term?'收入分成':'分润比例',text:allowed&&rate!==null&&Number.isInteger(rate)&&rate>=0&&rate<=10000?
  '合作商 '+(rate/100).toFixed(2)+'% · 平台 '+((10000-rate)/100).toFixed(2)+'%':'待核对'};
}
