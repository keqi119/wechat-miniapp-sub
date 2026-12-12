export {sceneTemplateType,validateSceneTemplateContent,readSceneTemplate} from './scene-template';

import {ensure} from '../common/errors';
import {requireEffectiveContractChain} from '../order-changes/agreement-readiness';
import {effectiveTerms} from '../order-changes/context';
import {sceneServiceEndAt,readSceneServiceSource} from './service-source';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {assertMainCarSnapshot,mainCarSceneDocumentType} from '../luxury-maincar/policy';
import {readMainCarRule} from '../luxury-maincar/contracts';
import {checkOfferSources} from '../luxury-maincar/offers';

export async function sceneOffer(tx:any,id:string,options?:{retained:boolean}){
 const row=await tx.mainCarOfferVersion.findFirst({where:{id,status:'PUBLISHED'}});
 ensure(row&&(options?.retained||!await tx.mainCarOfferVersion.count({where:{offerId:row.offerId,status:'PUBLISHED',version:{gt:row.version}}})),409,'SCENE_OFFER_UNAVAILABLE','车型商品须为有效发布版本');
 return checkOfferSources(tx,row);
}
export async function liveTerms(tx:any,order:any){
 ensure(order.businessKind==='LUXURY_MAINCAR'&&order.status==='ACTIVE'&&order.currentAssignmentId&&order.serviceAnchor,409,'SCENE_ACTIVE_ORDER_REQUIRED','场景预约须有已实际交付的有效主驾订单');
 const assignment=await tx.vehicleAssignment.findFirst({where:{id:order.currentAssignmentId,orderId:order.id,customerId:order.customerId,vehicleId:order.vehicleId,status:'ACTIVE',endAt:null}});
 const handover=assignment?.deliveryHandoverId&&await tx.handover.findFirst({where:{id:assignment.deliveryHandoverId,orderId:order.id,customerId:order.customerId,assignmentId:assignment.id,vehicleId:assignment.vehicleId,status:'COMPLETED'}});
 ensure(handover?.completedAt&&handover.actualAt?.getTime()===assignment.startAt.getTime()&&assignment.startAt<=new Date(),409,'SCENE_ACTIVE_ORDER_REQUIRED','须有可追溯的实际交付记录');
 const chain=await requireEffectiveContractChain(tx,order.id);
 const segmented=isSegmentedMainCar(order),stages=await (segmented?tx.luxuryServiceSegment:tx.orderServiceStage).findMany({where:{orderId:order.id,customerId:order.customerId,status:'ACTIVE'},take:2});
 ensure(stages.length===1,409,'SCENE_TERMS_SOURCE','须有唯一生效服务段');
 const {stage,snapshot}=await readSceneServiceSource(tx,order,stages[0].id),terms=await effectiveTerms(tx,order);
 if(segmented)ensure(handover.luxurySegmentId===stage.id,409,'SCENE_TERMS_SOURCE');
 // The full chain above proves any signed permanent change; the initial promise remains immutable.
 const main=assertMainCarSnapshot(terms.effectiveMainCarSnapshot??order.finalPlanSnapshot.mainCarSnapshot);
 await readMainCarRule(tx,main.scenePolicy.document,mainCarSceneDocumentType(main),true);
 if(!segmented)ensure(snapshot.source.agreement.originalContractId===chain.original.contractId&&snapshot.source.agreement.originalArchiveVersionId===chain.original.archiveVersionId,409,'SCENE_TERMS_SOURCE','服务段与主合同档案不符');
 return {assignment,main,terms,chain,stage,serviceScope:segmented?'SEGMENT' as const:undefined,serviceEndAt:new Date(sceneServiceEndAt(snapshot))};
}
export async function replacementSource(tx:any,id:string,order:any,assignment:any){
 const work=await tx.assetWorkOrder.findUnique({where:{id},include:{sourceServiceRequest:true}});
 const service=work?.sourceServiceRequest;
 ensure(work&&work.vehicleId===assignment.vehicleId&&['REPAIR','MAINTENANCE'].includes(work.kind)&&['PENDING','IN_PROGRESS','WAITING_EXTERNAL','PENDING_ACCEPTANCE'].includes(work.status)&&work.occurredAt>=assignment.startAt&&work.occurredAt<=new Date()&&(!service||(service.orderId===order.id&&service.customerId===order.customerId)),409,'SCENE_WORK_ORDER_REQUIRED','须核实当前在用车辆的有效故障或保养工单');
 return {id:work.id,kind:work.kind,vehicleId:work.vehicleId,occurredAt:work.occurredAt.toISOString(),sourceServiceRequestId:work.sourceServiceRequestId};
}
export async function distanceSource(tx:any,id:string,operator:string){
 const f=await tx.storedFile.findFirst({where:{id,adminId:operator,customerId:null,purpose:'evidence',assetPrivateFile:null}});
 ensure(f&&f.size>0&&/^[0-9a-f]{64}$/.test(f.sha256),409,'SCENE_DISTANCE_EVIDENCE','请上传本次核定运距的依据');
 return {id:f.id,sha256:f.sha256};
}
