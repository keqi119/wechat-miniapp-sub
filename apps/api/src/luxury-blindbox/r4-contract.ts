import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {readElectronicSubscriptionOrigin,verifiedSubscriptionEffectiveAt} from '../electronic-documents/subscription';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxKind} from './reservations';
import {blindBoxR4RuleVersion,blindBoxR4Texts} from './r4-documents';
export {blindBoxR4RuleVersion} from './r4-documents';

export async function requireSignedBlindBoxR4(tx:Prisma.TransactionClient,orderId:string){
 const order=await tx.order.findUnique({where:{id:orderId}});
 const plan=order?.finalPlanSnapshot as {blindBoxPackageSnapshot?:{ruleVersionId?:string};lessorSnapshot?:{templateHash?:string}}|null;
 ensure(order?.businessKind===blindBoxKind&&order.originAppId===luxuryAppId&&plan?.blindBoxPackageSnapshot?.ruleVersionId===blindBoxR4RuleVersion&&
  plan.lessorSnapshot?.templateHash===hash(blindBoxR4Texts.subscription.content),
  409,'BLIND_BOX_R4_CONTRACT_REQUIRED','该订单缺少已签随机抽卡 R4 合同依据');
 const snapshot=parseBlindBoxPackageSnapshot(plan.blindBoxPackageSnapshot);
 // B01 binds the package and its original lessor. B02/B03 bind the VIN actually delivered.
 const archive=await readElectronicSubscriptionOrigin(tx,orderId);
 ensure(archive.ready&&archive.taskId&&archive.contractId,409,'BLIND_BOX_R4_CONTRACT_REQUIRED','请核对本单三方签署及完整归档凭证');
 const task=await tx.electronicSigningTask.findUniqueOrThrow({where:{id:archive.taskId},include:{parties:true}});
 return {orderId,customerId:order.customerId,contractId:archive.contractId,appId:luxuryAppId,effectiveAt:verifiedSubscriptionEffectiveAt(task),
  ruleVersionId:blindBoxR4RuleVersion,packageHash:snapshot.snapshotHash};
}
