import {z} from 'zod';
import {ensure} from '../common/errors';
import {isR4BreachOrder} from './customer-claims-policy';

const id=z.string().min(1).max(200);
const proofId=id.trim();
const note=z.string().trim().min(1).max(2000);
const instant=z.string().datetime({offset:true});
const whole=z.number().int().min(0).max(2147483647);
const speed=z.object({
 category:z.literal('EXCESS_SPEED'),clause:note,assignmentId:id,
 actualKmh:z.number().finite().positive(),limitKmh:z.number().finite().positive(),
 speedEvidenceFileId:proofId,limitEvidenceFileId:proofId
}).strict();
const record=z.object({
 reference:proofId,assignmentId:id,occurredAt:instant,points:whole,fineAmount:whole,
 officialEvidenceFileId:proofId,reviewEvidenceFileId:proofId,
 status:z.enum(['UNRESOLVED_ATTRIBUTABLE','RESOLVED','JUSTIFIED','DISPUTED'])
}).strict();
const traffic=z.object({
 category:z.literal('TRAFFIC_NEGLECT'),clause:note,noticeArrivedAt:instant,requirements:note,
 arrivalEvidenceFileId:proofId,noticeEvidenceFileId:proofId,records:z.array(record).min(1)
}).strict();
export const breachInput=z.union([
 z.object({category:z.enum(['OVERDUE_PAYMENT','OVERDUE_RETURN','USE_VIOLATION','MATERIAL_RISK']),billId:id.optional(),clause:note}).strict(),
 speed,traffic
]);
const roadGround=z.union([speed,traffic]);
export function isRoadGround(category:string){return category==='EXCESS_SPEED'||category==='TRAFFIC_NEGLECT';}
type Assignment={id:string;vehicleId:string;startAt:Date;endAt:Date|null};

export async function breachAssignments(tx:any,order:any):Promise<Assignment[]>{
 const rows=await tx.vehicleAssignment.findMany({
  where:{orderId:order.id,customerId:order.customerId},orderBy:{startAt:'desc'},
  select:{id:true,vehicleId:true,orderId:true,customerId:true,startAt:true,endAt:true}
 });
 return rows.map((a:any)=>{
  ensure(a.orderId===order.id&&a.customerId===order.customerId,409,'BREACH_ASSIGNMENT_REQUIRED','请核对本合同车辆交付记录');
  return {id:a.id,vehicleId:a.vehicleId,startAt:a.startAt,endAt:a.endAt};
 });
}

function checkNotice(b:z.infer<typeof traffic>,asOf:number){
 const arrival=Date.parse(b.noticeArrivedAt),deadline=arrival+7*86400000;
 ensure(asOf>deadline,409,'TRAFFIC_DEADLINE','自违法处理通知实际到达起尚未超过七个自然日');
 ensure(new Set(b.records.map(r=>r.reference)).size===b.records.length,409,'TRAFFIC_DUPLICATE','同一官方违法记录不能重复计算');
 ensure(b.records.every(r=>Date.parse(r.occurredAt)<=arrival),409,'TRAFFIC_NOTICE_SCOPE','通知不能包含到达后才发生的违法记录');
 return new Date(deadline).toISOString();
}

// Establish eligibility for a proposal only. The termination still needs proof of service,
// an independent review, an effective fact and the separately reviewed financial claim.
export async function freezeRoadGround(tx:any,order:any,input:any){
 ensure(isR4BreachOrder(order),409,'BREACH_R4_REQUIRED','本单签署版本不适用该违约事实类别');
 const b=roadGround.parse(input.breach);
 const at=Date.parse(input.groundOccurredAt),effect=Date.parse(input.effectAt);
 ensure(input.ground==='SERIOUS_BREACH'&&at<=effect&&effect<=Date.now(),409,'BREACH_GROUND_MISMATCH');
 ensure(input.notices?.length===2&&input.notices.every((n:any)=>[n.arrivedAt,n.promptArrivedAt].every(t=>Date.parse(t)>=at&&Date.parse(t)<=effect))
  &&(!input.cure||Date.parse(input.cure.arrivedAt)>=at),409,'BREACH_NOTICE_SEQUENCE','催告及解除通知须以已经发生的违约事实为依据');
 const assignments=await breachAssignments(tx,order);
 function vehicle(assignmentId:string,occurredAt:number){
  const a=assignments.find(a=>a.id===assignmentId);
  ensure(a?.vehicleId&&+a.startAt<=occurredAt&&(!a.endAt||occurredAt<+a.endAt),409,'BREACH_ASSIGNMENT_REQUIRED','违法车辆及时间须属于本单实际交付使用期间');
  return a.vehicleId;
 }
 function proof(...ids:string[]){
  ensure(ids.every(id=>input.groundEvidenceFileIds?.includes(id)),409,'BREACH_GROUND_EVIDENCE_REQUIRED','请将各项依据与本次违约事实凭据一并提交');
 }
 if(b.category==='EXCESS_SPEED'){
  proof(b.speedEvidenceFileId,b.limitEvidenceFileId);
  ensure(b.actualKmh>=180&&b.actualKmh>b.limitKmh,409,'BREACH_SPEED_THRESHOLD','须有实际车速达到 180 公里/小时且超过道路限速的依据');
  return {facts:b,vehicleId:vehicle(b.assignmentId,at)};
 }
 const deadline=checkNotice(b,at);
 proof(b.arrivalEvidenceFileId,b.noticeEvidenceFileId);
 let unresolvedPoints=0;
 const vehicleIds=b.records.map(r=>{
  proof(r.officialEvidenceFileId,r.reviewEvidenceFileId);
  if(r.status==='UNRESOLVED_ATTRIBUTABLE')unresolvedPoints+=r.points;
  return vehicle(r.assignmentId,Date.parse(r.occurredAt));
 });
 ensure(Number.isSafeInteger(unresolvedPoints)&&unresolvedPoints>6,409,'TRAFFIC_POINTS','通知所列无正当理由仍未处理的本单违法记分须合计超过 6 分');
 return {facts:b,vehicleIds,deadline,unresolvedPoints};
}

// Arithmetic for a separately verified assistance event only. This is not a ledger or a bill.
// The caller must supply the full prior-record history, including other notices and months.
export function trafficAssistancePreview(notice:unknown,event:unknown,verifiedWorkFileIds:string[],alreadyCharged:string[]){
 const b=traffic.parse(notice);
 const work=z.object({performedAt:instant,evidenceFileId:proofId,references:z.array(proofId).min(1)}).strict().parse(event);
 const at=Date.parse(work.performedAt);
 checkNotice(b,at);
 ensure(at<=Date.now()&&verifiedWorkFileIds.includes(work.evidenceFileId),409,'TRAFFIC_ASSISTANCE_EVIDENCE');
 const selected=new Set(work.references),prior=new Set(alreadyCharged);
 ensure(selected.size===work.references.length&&b.records.filter(r=>selected.has(r.reference)).length===selected.size,409,'TRAFFIC_ASSISTANCE_SCOPE');
 const lines=b.records.filter(r=>selected.has(r.reference)&&!prior.has(r.reference)&&r.status==='UNRESOLVED_ATTRIBUTABLE'&&r.points>0)
  .map(({reference,points})=>({reference,points,amount:points*50000}));
 const amount=lines.reduce((sum,r)=>sum+r.amount,0);
 ensure(Number.isSafeInteger(amount)&&amount<=2147483647,409,'TRAFFIC_AMOUNT_INVALID');
 return {lines,amount};
}
