import assert from 'node:assert/strict';
import {command} from './seven-module-journey-fixtures';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';

export const firstMainCar={
 dailyRent:true,prepaidMonths:3,signedRevenue:true,
 matchedStock:{deposits:{3:7799800,6:7199800,12:6599800}},
 example:{
  model:{brand:'法拉利',name:'488 Spider',modelYear:2018},
  scene:{brand:'兰博基尼',name:'Urus',modelYear:2018},
  fees:{3:3899900,6:3599900,12:3299900},mileagePerMonthKm:2000
 }
} as const;

export async function handover(h:any,orderId:string,customer:any,type:'RETURN'|'DELIVERY',readingKm:number,returnReason:'CUSTOMER_VOLUNTARY'|'NORMAL_SEGMENT_END'='CUSTOMER_VOLUNTARY'){
 const staff=await h.db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}}),ctx={admin:staff};
 const controller=new WorkflowsController(h.db,{} as any,{} as any);
 const order=await h.db.order.findUniqueOrThrow({where:{id:orderId}});
 const photo=await h.proof(h.maker,'handover',true);
 const event:any=await controller.handover({orderId,type,...(type==='RETURN'?{segmentReturnReason:returnReason}:{}),
  actualAt:new Date().toISOString(),readingKm,fileIds:[photo.id],checklist:[{label:'conditionChecklist',value:'合成月付交还'}],...command(order.revision)},ctx);
 const published:any=await controller.publishHandover(event.id,ctx,command(event.revision));
 const record=published.onlineRecordSnapshot;
 await new FilesController(h.db).customerRead(photo.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});
 await controller.confirmHandover(event.id,{...command(published.revision),manifestHash:published.manifestHash,readFileIds:[photo.id],fileIds:[],
  documentId:record.documentId,termsVersion:record.termsVersion,termsHash:record.termsHash,termsAccepted:true},{customer:{id:customer.id}});
 if(type==='RETURN'){
  await assert.rejects(controller.complete(event.id,ctx,command(published.revision)),(e:any)=>e.getResponse?.().error?.code==='RETURN_CUSTODY_REQUIRED');
  const input={...command(),receivedAt:new Date().toISOString(),readingKm,storageLocation:'合成库位',evidenceFileIds:[photo.id],
    handoverRevision:published.revision,manifestHash:published.manifestHash};
  const url='/admin/handovers/'+event.id+'/received';
  const receipt=await h.post(url,input);
  assert.equal((await h.post(url,input)).id,receipt.id);
 }
 const complete=command(published.revision);
 await controller.complete(event.id,ctx,complete);
 await controller.complete(event.id,ctx,complete);
}
export async function refreshProof(h:any,orderId:string,customer:any){
 const task=await h.db.electronicSigningTask.findFirstOrThrow({where:{orderId,kind:'SUBSCRIPTION'}});
 const patch={checkedAt:new Date(),certCheckedAt:new Date()};
 await h.db.eSignAccount.update({where:{customerId:customer.id},data:patch});
 await h.db.ownerESignAccount.updateMany({where:{ownerId:{in:[task.ownerId,task.platformSubjectId]}},data:patch});
 await h.db.ownerSeal.updateMany({where:{ownerId:{in:[task.ownerId,task.platformSubjectId]}},data:{checkedAt:new Date()}});
}
