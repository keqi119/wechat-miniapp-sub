import type {BusinessField,BusinessValues} from './domain-commands';
type Row=Record<string,any>;
export const luxuryInputs:BusinessField[]=[
 ...['title','referenceNumber','frameworkVersion','frameworkFileId','validFrom','validUntil','notes'].map(key=>({key,label:key})),
 {key:'fileIds',label:'协议原件',kind:'files',uploadFields:{purpose:'contract'}},
 {key:'entries',label:'逐车约定',kind:'multi'},{key:'replacements',label:'替换确认',kind:'multi'},
];
const sharedKeys=['vehicleId','number','version','fileId','startsAt','endsAt','invoiceTerms','taxBasis','paymentTerms','statementDay'];
export const choices={
 mode:{FIXED_RENT:'固定保底租金',REVENUE_SHARE:'按收入分成'},
 partialDay:{ELAPSED_TIME:'按实际时长折算',AS_SIGNED:'按附件单独核定'},
 partialReceipt:{SOURCE_LINE:'按对应租金明细核销',AS_SIGNED:'按附件单独核定'},
 rounding:{LARGEST_REMAINDER:'最大余数法',AS_SIGNED:'按附件单独核定'},
 participation:{EXCLUDE:'不参与分成',ACTUAL_VIN:'计入实际用车 VIN',AS_SIGNED:'按附件单独核定'},
} as const;
const select=(source:Row,keys:string[])=>Object.fromEntries(keys.map(key=>[key,source[key]??'']));
export function setMode(row:Row,mode:string):Row{
 return mode===row.mode?row:{...select(row,sharedKeys),mode};
}
const decimal=(value:number)=>Math.floor(value/100)+'.'+String(value%100).padStart(2,'0');
function hundredths(input:unknown){
 const text=String(input??'').trim();
 if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(text))return null;
 const [whole,part='']=text.split('.');
 return Number(whole)*100+Number(part.padEnd(2,'0'));
}
export function rateHint(value:unknown){
 const n=hundredths(value);
 return n!==null&&n<=10000?'平台 '+decimal(10000-n)+'%':'填写合作商比例，最多两位小数';
}
export function vehicleSummary(row:Row){
 if(row.mode==='FIXED_RENT'&&Number.isInteger(row.monthlyAmountFen)&&row.monthlyAmountFen>0){
  const n=row.monthlyAmountFen;
  return '固定保底 ¥'+Math.floor(n/100).toLocaleString('en-US')+'.'+String(n%100).padStart(2,'0')+' / 自然月';
 }
 if(row.mode==='REVENUE_SHARE'&&Number.isInteger(row.partnerRateBps)&&row.partnerRateBps>=0&&row.partnerRateBps<=10000)
  return '合作商 '+decimal(row.partnerRateBps)+'% · 平台 '+decimal(10000-row.partnerRateBps)+'%';
 return '合作方式待核对';
}
export function modeLabel(terms:Row[]){
 const counts=[terms.filter(t=>t.mode==='FIXED_RENT').length,terms.filter(t=>t.mode==='REVENUE_SHARE').length];
 return [counts[0]&&'保底 '+counts[0]+' 辆',counts[1]&&'分成 '+counts[1]+' 辆'].filter(Boolean).join(' · ')||'待核对';
}
export function luxuryInitial(source:Row={}):BusinessValues {
 const terms=source.electronicTerms?.luxury;
 if(!terms)return {title:'车辆合作合同',fileIds:[],entries:[],replacements:[]};
 const entries=terms.vehicles.map((row:Row)=>({
  ...select(row,sharedKeys),mode:row.mode,startsAt:row.startsAt.slice(0,19),endsAt:row.endsAt.slice(0,19),
  ...(row.mode==='FIXED_RENT'?{monthlyAmount:decimal(row.monthlyAmountFen),partialDay:row.partialDay,suspensionTerms:row.suspensionTerms}:
   {partnerPercentage:decimal(row.partnerRateBps),...select(row,['partialReceipt','rounding','sceneDifference','excessMileage'])}),
 }));
 return {...select(source,['title','referenceNumber','validFrom','validUntil','notes']),frameworkVersion:terms.frameworkVersion,
  frameworkFileId:terms.frameworkFileId,fileIds:[...source.fileIds],entries,replacements:source.electronicTerms.replacements||[]};
}
function calendarDate(s:string){
 return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
}
function instant(value:string){
 if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)||!calendarDate(value.slice(0,10)))return '';
 return value+(value.length===16?':00':'')+'+08:00';
}
function required(value:unknown,label:string,max=128){
 const s=typeof value==='string'?value.trim():'';
 if(!s||s.length>max)throw Error(label+'须填写，最多 '+max+' 字');
 return s;
}
function option(options:object,value:string,label:string){
 if(!Object.hasOwn(options,value))throw Error('请选择'+label);
 return value;
}
function makeTerm(row:Row,i:number,files:string[],first:number,last:number):Row{
 const prefix='第 '+(i+1)+' 辆 · ';
 const check=(key:string,label:string,max=128)=>required(row[key],prefix+label,max);
 const mode=option(choices.mode,row.mode,prefix+'合作方式');
 const startsAt=instant(row.startsAt),endsAt=instant(row.endsAt);
 if(!(first<=Date.parse(startsAt)&&Date.parse(startsAt)<Date.parse(endsAt)&&Date.parse(endsAt)<=last))throw Error(prefix+'请核对逐车起止时刻和 C01 期限');
 if(!files.includes(row.fileId))throw Error(prefix+'请选择已上传的逐车约定');
 if(!/^(?:[1-9]|[12]\d|3[01])$/.test(String(row.statementDay)))throw Error(prefix+'月度对账日须为 1 至 31');
 const base={mode,vehicleId:check('vehicleId','车辆'),fileId:row.fileId,number:check('number','约定编号'),version:check('version','约定版本'),
  startsAt,endsAt,statementDay:Number(row.statementDay),invoiceTerms:check('invoiceTerms','开票约定',500),
  paymentTerms:check('paymentTerms','付款期限',500),taxBasis:check('taxBasis','价税口径',500)};
 if(mode==='FIXED_RENT'){
  const monthlyAmountFen=hundredths(row.monthlyAmount);
  if(!monthlyAmountFen||monthlyAmountFen>2147483647)throw Error(prefix+'保底月额须为 0.01 至 21,474,836.47 元，最多两位小数');
  return {...base,monthlyAmountFen,partialDay:option(choices.partialDay,row.partialDay,prefix+'不足整日算法'),suspensionTerms:check('suspensionTerms','停供处理',500)};
 }
 const partnerRateBps=hundredths(row.partnerPercentage);
 if(partnerRateBps===null||partnerRateBps>10000)throw Error(prefix+'合作商分成比例须为 0% 至 100%，最多两位小数');
 return {...base,partnerRateBps,partialReceipt:option(choices.partialReceipt,row.partialReceipt,prefix+'部分到账处理'),
  rounding:option(choices.rounding,row.rounding,prefix+'分配尾差'),sceneDifference:option(choices.participation,row.sceneDifference,prefix+'场景补差'),
  excessMileage:option(choices.participation,row.excessMileage,prefix+'超里程费')};
}
export function luxuryBody(values:Row,agreementId?:string){
 const {validFrom,validUntil,fileIds,entries,frameworkFileId,replacements=[]}=values;
 if(!calendarDate(validFrom)||!calendarDate(validUntil)||validUntil<validFrom)throw Error('请核对 C01 合作起止日');
 if(!fileIds?.includes(frameworkFileId)||new Set(fileIds).size!==fileIds.length)throw Error('请上传不重复的原件并选择 C01');
 if(!entries?.length||entries.length>500)throw Error('请选择 1 至 500 辆合作车辆');
 const first=Date.parse(validFrom+'T00:00:00+08:00'),last=Date.parse(validUntil+'T00:00:00+08:00')+86400000;
 const vehicles:Row[]=entries.map((row:Row,i:number)=>makeTerm(row,i,fileIds,first,last));
 const vehicleIds=vehicles.map(v=>v.vehicleId);
 if(new Set(vehicleIds).size!==vehicleIds.length)throw Error('同一车辆只能约定一种合作方式');
 const replaced=new Set<string>();
 for(const r of replacements){
  if(!vehicleIds.includes(r.vehicleId)||replaced.has(r.vehicleId)||!r.agreementId||!Number.isSafeInteger(r.revision)||r.revision<0)
   throw Error('车辆关联发生变化，请重新核对替换确认');
  replaced.add(r.vehicleId);
 }
 return {cooperationMode:'SIMPLE',status:'DRAFT',...(agreementId?{agreementId}:{}),title:required(values.title,'合同名称',100),
  referenceNumber:required(values.referenceNumber,'C01 编号',100),validFrom,validUntil,notes:values.notes||'',
  fileIds,vehicleIds,replacements,partnerRateBps:null,luxuryTerms:{schema:'LUXURY_COOPERATION_R4',
   frameworkVersion:required(values.frameworkVersion,'C01 版本'),frameworkFileId,vehicles}};
}
