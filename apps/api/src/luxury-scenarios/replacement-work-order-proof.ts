import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';

export function replacementWorkOrderProof(work:any,order:{id:string;customerId:string},frozen:any){
 ensure(work&&['REPAIR','MAINTENANCE'].includes(work.kind)&&work.occurredAt instanceof Date,409,'SCENE_WORK_ORDER_REQUIRED');
 const proof={id:work.id,kind:work.kind,vehicleId:work.vehicleId,occurredAt:work.occurredAt.toISOString(),sourceServiceRequestId:work.sourceServiceRequestId};
 const service=work.sourceServiceRequest;
 ensure(canonicalHash(proof)===canonicalHash(frozen)&&(!work.sourceServiceRequestId||service?.id===work.sourceServiceRequestId&&service.orderId===order.id&&service.customerId===order.customerId),409,'SCENE_WORK_ORDER_REQUIRED','代用车辆须关联原核定工单和本单服务来源');
 return proof;
}
