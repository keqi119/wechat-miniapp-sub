import {ensure} from '../common/errors';
import {blindBoxDocumentTypes} from './package-documents';
import {matchesBlindBoxR4Document} from './r4-documents';

export function retentionWindow(now:Date,startsAt:Date,endsAt:Date,dueAt:Date,segmentEndAt:Date,
 intervals:readonly {startsAt:Date;endsAt:Date}[]){
 ensure(Number.isFinite(+startsAt)&&Number.isFinite(+endsAt)&&startsAt>=now&&startsAt>=dueAt&&startsAt<endsAt&&endsAt<=segmentEndAt,
  409,'BLIND_BOX_RETENTION_WINDOW','留用应提前约定，须从本车轮换到期时或之后开始，并在本次有效用车段内结束');
 ensure(!intervals.some(prior=>prior.startsAt<endsAt&&prior.endsAt>startsAt),409,'BLIND_BOX_RETENTION_OVERLAP','该车在本次期间已有留用约定');
}
export function retentionArchiveStatus(lastSignedAt:Date,startsAt:Date,vehicleChanged:boolean){
 return lastSignedAt<=startsAt&&!vehicleChanged?'EFFECTIVE':'REVIEW';
}
export const archivedRetention={status:'EFFECTIVE',archiveVersionId:{not:null}} as const;
export async function readEffectiveRotationDeadline(tx:any,custody:{id:string;rotationDueAt:Date}):Promise<Date>{
 const last=await tx.luxuryBlindBoxRetention.findFirst({where:{custodyId:custody.id,...archivedRetention},
  orderBy:{endsAt:'desc'},select:{endsAt:true}});
 return last?.endsAt??custody.rotationDueAt;
}
/** A signed B04 changes the next operational deadline only. Keep the original 720-hour custody clock intact. */
export function custodyRotationView<T extends {status:string}>(
 custody:{rotationDueAt:Date;noticeDueAt:Date|null;segmentEndAt:Date;returnedAt:Date|null},deadline:Date,rotation:T|null,
){
 const extended=deadline>custody.rotationDueAt;
 const rotationDueAt=extended?deadline:custody.rotationDueAt;
 const noticeDueAt=rotationDueAt<custody.segmentEndAt?new Date(+rotationDueAt-72*3600000):null;
 return {baseRotationDueAt:custody.rotationDueAt,baseNoticeDueAt:custody.noticeDueAt,rotationDueAt,noticeDueAt,
  rotation:extended&&!custody.returnedAt&&rotation?.status==='CANCELLED'?null:rotation};
}
/** Per-transaction field rows are emitted from the frozen quote. Later return and settlement facts stay in B08. */
export function retentionBody(template:any,kind:string,retention:boolean):string{
 ensure(retention&&(kind==='VEHICLE_SWAP'||kind==='BLIND_BOX_CROSS_RETENTION')&&template?.type===blindBoxDocumentTypes.designated&&matchesBlindBoxR4Document('designated',template)&&
  template.status==='PUBLISHED'&&template.confirmedBy&&template.confirmedAt&&template.version>=1,
  409,'BLIND_BOX_RETENTION_TEMPLATE','本次留用须使用本单冻结且已启用的 R4 付费指定换用及原车留用确认单');
 return template.content.split('签署确认\n')[0].split('\n').filter((line:string)=>!line.includes(' ｜ ')).join('\n').trim();
}
