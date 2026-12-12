import {ensure} from '../common/errors';
import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {inspectUnstartedReturn} from './release-unstarted-return';
import {requireScenarioLegSource} from './source';

/** The only pending change that a final segment return may replace is its unstarted restoration. */
export async function assertSegmentReturnChanges(tx:any,order:any){
 ensure(isSegmentedMainCar(order)&&order.currentAssignmentId,409,'SEGMENT_RETURN_SOURCE');
 const pending=await tx.orderChange.findMany({where:{orderId:order.id,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}});
 if(!pending.length)return false;
 const a=await tx.vehicleAssignment.findUnique({where:{id:order.currentAssignmentId}}),c=a?.changeId?await tx.orderChange.findUnique({where:{id:a.changeId}}):null;
 ensure(c?.kind==='LUXURY_SCENE'&&c.leg==='OUTBOUND'&&c.status==='APPLIED'&&a.orderId===order.id&&a.customerId===order.customerId&&a.status==='ACTIVE',409,'ORDER_CHANGE_PENDING');
 const src=await requireScenarioLegSource(tx,c.id),ret=pending[0];
 ensure(pending.length===1&&ret.kind==='LUXURY_SCENE'&&ret.leg==='RETURN'&&ret.scenarioId===src.booking.id&&!ret.returnHandoverId&&!ret.deliveryHandoverId,409,'ORDER_CHANGE_PENDING');
 const remedy=await(await import('./amendment-proof')).effectiveSceneRemedy(tx,src.booking);
 await inspectUnstartedReturn(tx,{order,booking:src.booking},{out:c,quote:src.q,s:src.s},remedy?.effectiveReturnDisposition??src.booking.returnDisposition);return true;
}
