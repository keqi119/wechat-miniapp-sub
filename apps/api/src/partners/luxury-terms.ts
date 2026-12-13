import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import type {CooperationSourceFile} from '../electronic-documents/simple-cooperation-files';

// This choice is made when the new agreement is drawn up. It cannot be inferred
// from a missing rate, a customer product or any historical fixed monthly amount.
const ref=z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001f]+$/);
const note=z.string().trim().min(1).max(500);
const instant=z.iso.datetime({offset:true,precision:0}).refine(value=>value.endsWith('+08:00'),'请使用北京时间');
const common={
 vehicleId:ref, number:ref, version:ref, fileId:ref, startsAt:instant, endsAt:instant,
 taxBasis:note, invoiceTerms:note, statementDay:z.number().int().min(1).max(31), paymentTerms:note,
};
const participation=z.enum(['EXCLUDE','ACTUAL_VIN','AS_SIGNED']);
const byVehicle=z.discriminatedUnion('mode',[
 z.object({...common,mode:z.literal('FIXED_RENT'),monthlyAmountFen:z.number().int().min(1).max(2147483647),
  partialDay:z.enum(['ELAPSED_TIME','AS_SIGNED']),suspensionTerms:note}).strict(),
 z.object({...common,mode:z.literal('REVENUE_SHARE'),partnerRateBps:z.number().int().min(0).max(10000),
  partialReceipt:z.enum(['SOURCE_LINE','AS_SIGNED']),rounding:z.enum(['LARGEST_REMAINDER','AS_SIGNED']),
  sceneDifference:participation,excessMileage:participation}).strict(),
]);
export const luxuryTermsInput=z.object({
 schema:z.literal('LUXURY_COOPERATION_R4'),frameworkVersion:ref,frameworkFileId:ref,
 vehicles:z.array(byVehicle).min(1).max(500),
}).strict();
type Request=z.infer<typeof luxuryTermsInput>;
type VehicleData={id:string;vin?:string|null;plateNumber?:string|null;model:string;brand:string;year:number};
type Frame={vehicleIds:string[];partnerRateBps?:number|null;validFrom?:string|null;validUntil?:string|null;referenceNumber:string};
const identity=z.object({vin:z.string().trim().toUpperCase().regex(/^[A-HJ-NPR-Z0-9]{17}$/),plateNumber:ref,brand:ref,model:ref,year:z.number().int().min(1886).max(9999)});
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const sourced=identity.extend({sha256:sha});
const frozenSchema=luxuryTermsInput.extend({frameworkNumber:ref,frameworkSha256:sha,
 vehicles:z.array(z.discriminatedUnion('mode',[
  byVehicle.options[0].extend(sourced.shape),byVehicle.options[1].extend(sourced.shape)
 ])).min(1).max(500)});
export type LuxuryTerms=z.infer<typeof frozenSchema>;
export type LuxuryVehicleTerm=LuxuryTerms['vehicles'][number];
export type TermRange={startDate:string;endDate:string}|{startsAt:Date;endsAt:Date};
const day=(d:string)=>Date.parse(d+'T00:00:00+08:00');
const dateRange=(from:string,until:string)=>[day(z.iso.date().parse(from)),day(z.iso.date().parse(until))+86400000];

function fileHashes(files:CooperationSourceFile[]){
 const hashes=new Map(files.map(f=>[f.fileId,sha.parse(f.sha256)]));
 ensure(hashes.size===files.length,409,'LUXURY_TERM_FILE','请核对交易原件，不能重复登记文件');
 return hashes;
}

function validate(t:LuxuryTerms,frame:Frame,files:CooperationSourceFile[]){
 ensure(frame.partnerRateBps==null&&frame.referenceNumber===t.frameworkNumber&&frame.validFrom&&frame.validUntil,409,
  'LUXURY_TERM_FRAME','请填明 C01 编号、合作起止日，逐车约定不填写统一比例');
 const hashes=fileHashes(files);
 ensure(hashes.get(t.frameworkFileId)===t.frameworkSha256,409,'LUXURY_TERM_FILE','C01 原件与本版登记不一致');
 const [first,last]=dateRange(frame.validFrom,frame.validUntil);
 const ids=new Set(frame.vehicleIds),vins=new Set<string>();
 ensure(ids.size===frame.vehicleIds.length&&t.vehicles.length===ids.size,409,'LUXURY_TERM_SCOPE','每辆关联车辆须有一份交易约定');
 for(const row of t.vehicles){
  ensure(ids.delete(row.vehicleId)&&!vins.has(row.vin),409,'LUXURY_TERM_SCOPE','同一车辆只能登记一种合作方式，请核对车辆及 VIN');
  vins.add(row.vin);
  ensure(hashes.get(row.fileId)===row.sha256,409,'LUXURY_TERM_FILE','逐车约定原件与本版登记不一致');
  const start=Date.parse(row.startsAt),end=Date.parse(row.endsAt);
  ensure(first<=start&&start<end&&end<=last,409,'LUXURY_TERM_RANGE','逐车有效时段须位于 C01 期限内，截止时刻不含在内');
 }
 return t;
}

export function freezeLuxuryTerms(input:Request,frame:Frame,files:CooperationSourceFile[],vehicles:VehicleData[]):LuxuryTerms{
 const hashes=fileHashes(files);
 const stock=new Map(vehicles.map(v=>[v.id,v]));
 const rows=input.vehicles.map(row=>{
  const fact=identity.safeParse(stock.get(row.vehicleId));
  ensure(fact.success,409,'LUXURY_TERM_VEHICLE','请核实车辆的 VIN、车牌、真实品牌车型和年款');
  ensure(hashes.has(row.fileId),409,'LUXURY_TERM_FILE','请选择对应的交易约定原件');
  return {...row,...fact.data,sha256:hashes.get(row.fileId)};
 }).sort((a,b)=>a.vehicleId<b.vehicleId?-1:a.vehicleId>b.vehicleId?1:0);
 return validate(frozenSchema.parse({...input,frameworkNumber:frame.referenceNumber,frameworkSha256:hashes.get(input.frameworkFileId),vehicles:rows}),frame,files);
}

export function readLuxuryTerms(version:any):LuxuryTerms|null{
 const terms=version?.electronicTerms;
 if(!terms||!Object.hasOwn(terms,'luxury'))return null;
 ensure(version.executionMode==='ELECTRONIC'&&terms.schema==='NINDA_SIMPLE_COOPERATION_V1'&&terms.kind==='COOPERATION'&&
  !terms.template&&version.partnerRateBps===null&&Array.isArray(terms.sourceFiles),409,'LUXURY_TERM_FRAME','逐车约定须采用本版合作原件及双方电子签署');
 const parsed=frozenSchema.safeParse(terms.luxury);
 ensure(parsed.success,409,'LUXURY_TERM_INCOMPLETE','逐车交易约定不完整，请核对原件并另存草稿');
 return validate(parsed.data,version,terms.sourceFiles);
}

function sameVehicle(term:LuxuryVehicleTerm,vehicle:VehicleData){
 const now=identity.safeParse(vehicle);
 return now.success&&term.vehicleId===vehicle.id&&canonicalHash(identity.parse(term))===canonicalHash(now.data);
}
export function checkLuxuryVehicles(terms:LuxuryTerms,vehicles:VehicleData[]){
 const stock=new Map(vehicles.map(v=>[v.id,v]));
 ensure(terms.vehicles.every(row=>{
  const v=stock.get(row.vehicleId);return !!v&&sameVehicle(row,v);
 }),409,'LUXURY_TERM_VEHICLE_CHANGED','交易约定中的 VIN、车牌或实际车型年款已变化，请重新核对');
}
export async function assertLuxurySource(tx:any,version:any){
 const terms=readLuxuryTerms(version);
 if(terms)checkLuxuryVehicles(terms,await tx.vehicle.findMany({where:{id:{in:version.vehicleIds}}}));
 return terms;
}

export function vehicleTermFor(version:any,vehicle:VehicleData,range:TermRange){
 const row=readLuxuryTerms(version)?.vehicles.find(v=>v.vehicleId===vehicle.id);
 if(!row||!sameVehicle(row,vehicle))return null;
 const [start,end]='startsAt' in range?[range.startsAt.getTime(),range.endsAt.getTime()]:dateRange(range.startDate,range.endDate);
 return start<end&&Date.parse(row.startsAt)<=start&&end<=Date.parse(row.endsAt)?row:null;
}

const perFee={EXCLUDE:'不分成',ACTUAL_VIN:'归入实际用车 VIN',AS_SIGNED:'按签署附件另行核定'};
const amount=(fen:number)=>Math.floor(fen/100)+'.'+String(fen%100).padStart(2,'0');
const time=(value:string)=>value.slice(0,19).replace('T',' ');
export function luxuryRegistrationGroups(t:LuxuryTerms):string[][]{
 const groups=[[`C01　${t.frameworkNumber} / ${t.frameworkVersion}`,'逐车有效时段均使用北京时间，包含开始时刻，不含截止时刻。',`原件 SHA-256 ${t.frameworkSha256}`]];
 for(const v of t.vehicles){
  const lines:string[]=[];
  lines.push(`${v.mode==='FIXED_RENT'?'C02 固定保底':'C03 收入分成'}　${v.number} / ${v.version}`,
   `${v.plateNumber}　${v.brand} ${v.model} ${v.year} 款　VIN ${v.vin}`,
   `${time(v.startsAt)} 至 ${time(v.endsAt)}`);
  if(v.mode==='FIXED_RENT')lines.push(`每车人民币 ${amount(v.monthlyAmountFen)} 元／自然月。可供空置不扣。部分日${v.partialDay==='ELAPSED_TIME'?'按实际有效时长占当日时长的比例计付':'按签署附件另行核定'}。`,`停供与维护责任　${v.suspensionTerms}`);
  else lines.push(`合作商 ${amount(v.partnerRateBps)}%　平台 ${amount(10000-v.partnerRateBps)}%`,
   `部分收款${v.partialReceipt==='SOURCE_LINE'?'按核销的原费用行归集':'按签署附件另行核定'}。`,`尾差${v.rounding==='LARGEST_REMAINDER'?'按最大余数法，余数相同按履约先后顺序。逐行分成四舍五入至分':'按签署附件另行核定'}。`,
   `主驾场景补差${perFee[v.sceneDifference]}，超里程费${perFee[v.excessMileage]}。`);
  lines.push(`价税口径　${v.taxBasis}　开票条件　${v.invoiceTerms}`,`次月 ${v.statementDay} 日前对账　付款约定　${v.paymentTerms}`,`交易原件 SHA-256 ${v.sha256}`);
  groups.push(lines);
 }
 return groups;
}
export function luxuryRegistrationLines(t:LuxuryTerms){return luxuryRegistrationGroups(t).flat();}
