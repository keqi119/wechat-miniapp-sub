import {z} from 'zod';
import {ensure} from '../common/errors';
import {settleRotationUse,type RotationLiabilityWindow,type RotationUse} from './rotation-pricing';

export const rotationOverdueType='BLIND_BOX_ROTATION_OVERDUE';
const stamp=z.iso.datetime({offset:true}).transform(value=>new Date(value).toISOString());
const record=z.object({
 startsAt:stamp,endsAt:stamp,
 kind:z.enum(['CUSTOMER','NO_STOCK','ENTRY_OUTAGE','CANNOT_RECEIVE','SUPPLIER','SETTLED','UNVERIFIED']),
 reason:z.string().trim().min(1).max(500),
 evidenceFileId:z.string().trim().min(1).max(128).refine(id=>!id.includes('\0')),
}).strict();
export const rotationReviewInput=z.object({intervals:z.array(record).max(100)}).strict();
export type ReviewRow=z.infer<typeof record>;
export type ConfirmedWindow=Omit<RotationLiabilityWindow,'startAt'|'endAt'|'customerFaultEvidenceId'>&{usableUntil:number};
export type RotationHistory=Omit<RotationUse,'liabilityWindows'>;

// Unverified gaps are never charged. An exclusion always wins over any overlapping finding.
export function rotationAssessment(use:RotationHistory,proofs:readonly ConfirmedWindow[],facts:readonly ReviewRow[]){
 const periods=settleRotationUse({...use,liabilityWindows:[]}).overdue.events;
 const rows=facts.map(r=>({...r,startAt:Date.parse(r.startsAt),endAt:Date.parse(r.endsAt)}));
 for(const row of rows){
  ensure(row.startAt<row.endAt&&periods.some(p=>row.startAt>=p.dueAt&&row.endAt<=p.endAt),
   409,'BLIND_BOX_OVERDUE_PERIOD','归责和排除时段须落在同一次期限届满至实际归还或已生效留用之间');
 }
 const excluded=rows.filter(f=>f.kind!=='CUSTOMER');
 const liabilityWindows:RotationLiabilityWindow[]=[];
 for(const period of periods){
  const {dueAt,endAt}=period;
  const spans=rows.filter(row=>row.kind==='CUSTOMER'&&row.startAt>=dueAt&&row.endAt<=endAt);
  const evidence=proofs.filter(p=>p.dueAt===dueAt&&p.usableUntil>dueAt);
  if(!spans.length||!evidence.length)continue;
  const cuts=new Set<number>([dueAt,endAt]);
  for(const row of rows)if(row.endAt>dueAt&&row.startAt<endAt){cuts.add(row.startAt);cuts.add(row.endAt);}
  for(const p of evidence)cuts.add(Math.min(p.usableUntil,endAt));
  const points=[...cuts].sort((a,b)=>a-b);
  for(let i=1;i<points.length;i++){
   const startAt=points[i-1],until=points[i];
   if(excluded.some(f=>f.startAt<until&&f.endAt>startAt))continue;
   const customer=spans.find(f=>f.startAt<=startAt&&f.endAt>=until);
   if(!customer)continue;
   for(const p of evidence)if(until<=p.usableUntil)liabilityWindows.push({...p,startAt,endAt:until,customerFaultEvidenceId:customer.evidenceFileId});
  }
 }
 return settleRotationUse({...use,liabilityWindows}).overdue;
}
