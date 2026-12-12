const count=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0;
export function isCurrentCommercialOrder(value:Record<string,any>){return (value.finalPlanSnapshot?.mainCarSnapshot??value.mainCarSnapshot)?.segmentedPolicy?.commercialRevision==='LUXURY_MAINCAR_COMMERCIAL_V2';}
export function readCustomerCharges(v:any,orderId:string){
 if(v?.orderId!==orderId||!count(v.revision)||!Array.isArray(v.items)||v.items.some((r:any)=>r.orderId!==orderId||!r.id||!count(r.revision)||!count(r.amount)||!/^[a-f0-9]{64}$/.test(r.sourceHash)||!['ACCIDENT','SERIOUS_BREACH'].includes(r.kind)||r.kind==='ACCIDENT'&&r.canRespond))throw Error('费用来源与本单不一致，请刷新核对');
 return v;
}
export function readRecoveries(v:any,orderId:string){
 if(v?.orderId!==orderId||!Array.isArray(v.items)||v.items.some((r:any)=>r.orderId!==orderId||!r.id||!count(r.revision)||!/^[a-f0-9]{64}$/.test(r.sourceHash)))throw Error('实际收回记录与本单不一致，请刷新核对');return v;
}
export function accidentBody(sources:any,v:Record<string,any>){
 const source=sources?.accidents?.find((r:any)=>(r.choiceId??r.id)===v.serviceRequestId);
 if(!source?.vehicleId||!source.assignmentId||!count(v.assessmentAmount)||v.assessmentAmount===0||!count(v.sameLossRecoveredAmount??0))throw Error('请选择本单事故并核对定损金额');
 return {kind:'ACCIDENT',serviceRequestId:source.id,vehicleId:source.vehicleId,assignmentId:source.assignmentId,accidentAt:v.accidentAt,loss:v.loss,assessmentAmount:v.assessmentAmount,responsible:v.responsible,sameLossRecoveredAmount:v.sameLossRecoveredAmount??0,...(v.sameLossRecoveryBasis?{sameLossRecoveryBasis:v.sameLossRecoveryBasis}:{}),assessmentReference:v.assessmentReference,evidenceFileIds:v.evidenceFileIds,note:v.note,offlineHandling:{status:v.offlineStatus,handledAt:v.handledAt,note:v.offlineNote,evidenceFileIds:v.offlineEvidence}};
}
export const chargeStatus:Record<string,string>={PROPOSED:'待内部复核',REVIEWED:'待核定争议',READY:'核定完成，待生成账单',EXECUTED:'账单已生成',REJECTED:'已退回'};
