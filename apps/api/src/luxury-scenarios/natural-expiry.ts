import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {ensure} from '../common/errors';
import {sceneServiceEndAt,readSceneServiceSource as readServiceStage} from './service-source';
import {releaseTerminalReturn} from './terminal-return';
import {readSignedRemedyChanges} from './exception-amendments';
import {confirmedSource} from './exception-facts';

type StageScope={orderId:string;customerId:string;sequence:number};
type StageRow=StageScope & {id:string;status:string};
export function effectiveExtensionCandidates(origin:StageScope,rows:StageRow[]){
 return rows.filter(row=>row.orderId===origin.orderId&&row.customerId===origin.customerId&&row.sequence>origin.sequence&&['ACTIVE','ENDED','RETURNED'].includes(row.status));
}
export async function requireNoEffectiveExtension(tx:any,order:any,stage:StageScope){
 if(isSegmentedMainCar(order))return; // A later independent segment does not extend this segment's end.
 const subsequent=await tx.orderServiceStage.findMany({where:{orderId:order.id,customerId:order.customerId,sequence:{gt:stage.sequence}},select:{id:true,orderId:true,customerId:true,sequence:true,status:true}});
 const [later]=effectiveExtensionCandidates(stage,subsequent);
 if(later){
  await readServiceStage(tx,order,later.id);
  ensure(false,409,'SCENE_EFFECTIVE_EXTENSION','已有后续有效服务来源，请核对确认版本');
 }
}

/** Caller holds the order and booking locks. No assignment or financial row is closed here. */
export async function applyNaturalExpiry(tx:any,ctx:any,actorId:string){
 const {booking:b,order,facts}=ctx;
 ensure(+b.serviceEndAt<=Date.now()&&!facts.some((f:any)=>['NATURAL_EXPIRY','TERMINATION_EXIT'].includes(f.kind)),409,'SCENE_EXPIRY_NOT_DUE');
 const {out,quote,s}=await confirmedSource(tx,b);
 const {stage,snapshot}=await readServiceStage(tx,order,b.termsSourceId);
 ensure(stage.snapshotHash===s.termsSourceHash&&['ACTIVE','ENDED','RETURNED'].includes(stage.status)&&sceneServiceEndAt(snapshot)===+b.serviceEndAt,409,'SCENE_EXPIRY_SOURCE');
 ensure(stage.orderId===order.id&&stage.customerId===order.customerId&&Number.isSafeInteger(stage.sequence)&&stage.sequence>0,409,'SCENE_EXPIRY_SOURCE');
 await requireNoEffectiveExtension(tx,order,{orderId:order.id,customerId:order.customerId,sequence:stage.sequence});
 const terms=await readSignedRemedyChanges(tx,b,quote,Date.now());
 ensure(!terms.stops.length,409,'SCENE_EXPIRY_SOURCE');
 const responsibility=facts.find((f:any)=>f.kind==='RESPONSIBILITY'&&f.sourceJson.kind==='PLATFORM_RESTORE_DELAY'&&f.sourceJson.startAt<+b.serviceEndAt&&(f.sourceJson.endAt??Infinity)>=+b.serviceEndAt);
 if(terms.disposition==='RESTORE_MAINCAR'){
  ensure(responsibility,409,'SCENE_EXPIRY_RESPONSIBILITY','须有跨到期的主驾恢复延迟证据');
 }
 const released=await releaseTerminalReturn(tx,ctx,actorId,{out,quote,s},terms.disposition);
 return {responsibility:responsibility?{id:responsibility.id,hash:responsibility.sourceHash}:null,amendments:terms.sources,effectiveAt:+b.serviceEndAt,stageId:stage.id,stageHash:stage.snapshotHash,quoteId:quote.id,quoteHash:quote.commercialHash,...released};
}
