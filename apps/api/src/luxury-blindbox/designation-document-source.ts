import type {Prisma} from '@prisma/client';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {periods,shanghaiDay} from '../usage/rules';
import {requireSignedDraw} from './r4-contract';
import {requireCurrentQualification} from '../customers/qualifications';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {archiveCommand} from '../offline-documents/command';
import type {ArchiveParty} from '../offline-documents/parties';
import {requireCurrentStaff} from '../auth/staff-session';
import type {DrawCandidateSnapshot} from './draw';
import {parseBlindBoxR4Terms} from './r4-order-terms';
import {approvedBlindBoxDocument,parseBlindBoxPackageSnapshot} from './package-policy';
import {drawRelease} from './draw-release';
import {flexRule} from './flex-policy';
import {readDesignationDisclosure} from './designation-disclosure';
import {checkedFeeTerms,signingTerms,type ConfirmedFees} from './designation-terms';
import {designationKinds,designationLabels} from './designation-document-kinds';

type Tx=Prisma.TransactionClient;
type Disclosure=Awaited<ReturnType<typeof readDesignationDisclosure>>;
export type DesignationScope={orderId:string;designationId:string;offerId:string};

export async function designationParties(tx:Tx,d:Disclosure){
 const {source:s}=d;
 const base=await tx.electronicSigningTask.findUniqueOrThrow({where:{contractId:s.contractId},include:{archiveVersion:true}});
 const parties=[...base.archiveVersion.partiesSnapshot as unknown as ArchiveParty[]];
 const owner=parties.find(p=>p.role==='OWNER'),platform=parties.find(p=>p.role==='PLATFORM');
 ensure(base.archiveVersion.contractNumber&&base.orderId===s.orderId&&base.customerId===s.customerId&&base.status==='ARCHIVED'&&base.kind==='SUBSCRIPTION'&&
  parties.length===3&&owner?.partyId===s.ownerId&&owner.name&&platform?.name&&parties.find(p=>p.role==='CUSTOMER')?.partyId===s.customerId,
  409,'BLIND_BOX_DESIGNATION_PARTIES','原订阅签署方与本次换车不符');
 const actual=await tx.vehicleOwner.findFirst({where:{id:s.target.lessorId,status:{not:'SUSPENDED'}}});
 ensure(actual?.name===s.target.lessorName&&actual.address?.trim()&&(actual.ordinaryContactPhone||actual.contactPhone)?.trim(),
  409,'BLIND_BOX_DESIGNATION_PARTIES','请核对本次实际出租方及其地址、联系资料');
 if(s.target.requiresB03){
  ensure(!parties.some(p=>p.partyId===actual.id),409,'BLIND_BOX_DESIGNATION_PARTIES','实际出租方不得与其他签约主体重复');
  parties.push({role:'ACTUAL_OWNER',partyId:actual.id,name:actual.name,subjectType:actual.subjectType,creditCode:actual.creditCode??undefined});
 }else ensure(actual.name===owner.name,409,'BLIND_BOX_DESIGNATION_PARTIES','原出租方资料已变更，请核对');
 return {parties,ownerName:owner.name,platformId:platform.partyId,mainNumber:base.archiveVersion.contractNumber,
  actualAddress:actual.address,actualPhone:actual.ordinaryContactPhone||actual.contactPhone};
}
export async function buildSigningSource(tx:Tx,d:Disclosure,terms:ConfirmedFees,now:Date){
 const {current,source:s,manifest:m,receipt}=d,request=d.row.designation;
 ensure(receipt,409,'BLIND_BOX_DESIGNATION_RECEIPT_REQUIRED','请客户先在本单查收本车资料和报价');
 const order=await tx.order.findUniqueOrThrow({where:{id:s.orderId}});
 const plan=order.finalPlanSnapshot as any,pkg=parseBlindBoxPackageSnapshot(plan.blindBoxPackageSnapshot);
 const baseTerms=parseBlindBoxR4Terms(plan.blindBoxQuote.orderTerms,plan.months);
 const release=drawRelease(pkg.ruleVersionId);
 ensure(release.rule!==flexRule||(current.ruleVersionId===flexRule&&current.contractEndAt&&baseTerms.totalMonths===plan.months),
  409,'DRAW_CONTRACT_EDITION','本次指定换用与原签订阅期限不一致');
 const parties=await designationParties(tx,d);
 const qualification=await requireCurrentQualification(tx,s.customerId,undefined,d.row.endsAt);
 const held=await tx.luxuryBlindBoxCustody.findUniqueOrThrow({where:{id:s.custodyId},include:{
  allocation:{include:{draws:{orderBy:{revision:'desc'},take:1}}},assignment:{include:{vehicle:{include:{modelDefinition:true}}}}}});
 const car=held.assignment.vehicle,draw=held.allocation.draws[0];
 const prior=(draw?.candidateSnapshot as unknown as DrawCandidateSnapshot)?.items.find(i=>i.key===draw.modelKey)?.vehicles.find(v=>v.vehicleId===s.vehicleId);
 ensure(prior&&prior.vehicleModelId===car.modelDefinitionId&&car.modelDefinition?.modelYear===prior.modelYear&&
  draw.vehicleId===car.id&&car.plateNumber&&held.vin&&s.packageHash===pkg.snapshotHash&&parties.mainNumber,
  409,'BLIND_BOX_DESIGNATION_PRIOR','请核对在用车辆、实际出租方和原车交接记录');
 const deposits=await tx.payment.findMany({where:{customerId:s.customerId,status:'SUCCEEDED',bill:{orderId:s.orderId,type:{in:['DEPOSIT','DEPOSIT_ADJUSTMENT']}}},
  include:{refunds:true,depositApplications:{include:depositApplicationInclude}}});
 const depositPaid=deposits.reduce((n,p)=>n+p.amount,0);
 const depositAvailable=deposits.reduce((n,p)=>n+depositPaymentCapacity(p,p.depositApplications),0);
 const templates=[];
 for(const kind of designationKinds(m.requiresB03,!!m.returnWindow)){
  const role=designationLabels[kind].role,ref=pkg.documents[role];
  const doc=await tx.legalDocument.findUniqueOrThrow({where:{id:ref.id}});
  ensure(release.matchesRef(role,ref)&&release.matches(role,doc)&&
   canonicalHash(approvedBlindBoxDocument(doc,role,now)??null)===canonicalHash(ref),
   409,'BLIND_BOX_DESIGNATION_TEMPLATE','请核对此单原签版本对应的指定换用、跨出租方及返程文书');
  templates.push({kind,ref,bodyHash:hash(doc.content)});
 }
 const stock=s.legs[0].stock;
 // Only offers originally issued with the return undertaking receive B05.
 // A revision cannot add documents to an already frozen signing source.
 let returnBasis;
 if(m.returnWindow){
  const {effectiveAt,contractId}=await requireSignedDraw(tx,s.orderId);
  const day=shanghaiDay(effectiveAt);
  const contractEndAt=current.contractEndAt??new Date(+effectiveAt+(+periods(day,12).at(-1)!.endDate-Date.parse(day)));
  ensure(d.presentation&&d.presentation.createdAt<=receipt.receivedAt&&contractId===s.contractId&&contractEndAt>=current.segmentEndAt&&s.legs[1]?.role==='RETURN'&&
   m.returnWindow.startsAt===m.endsAt&&Date.parse(m.returnWindow.endsAt)<=+current.segmentEndAt,
   409,'BLIND_BOX_RETURN_WINDOW','本次返程须与有效合同、用车段及留车期间一致');
  returnBasis={allocationId:held.allocationId,contractEndsAt:contractEndAt.toISOString(),presentedAt:d.presentation.createdAt.toISOString(),
   returnHoldId:s.legs[1].holdId,originalModelId:current.originalModelId};
 }
 return {kind:'R4_DESIGNATION_SIGNING' as const,...(release.rule===flexRule?{ruleVersionId:release.rule}:{}),orderId:s.orderId,offerId:d.row.id,designationId:request.id,appId:s.appId,customerId:s.customerId,
  receiptId:receipt.id,receivedAt:receipt.receivedAt.toISOString(),fingerprint:d.fingerprint,offerHash:d.row.sourceHash,offerRevision:d.row.revision,
  contractId:s.contractId,ownerId:s.ownerId,packageName:pkg.name,packageVersion:pkg.version,packageHash:s.packageHash,segmentId:s.segmentId,
  segmentEndAt:current.segmentEndAt.toISOString(),monthlyFen:pkg.monthlyFen,kilometersPerMonth:pkg.kilometersPerMonth,depositFen:pkg.depositFen,
  depositPaid,depositAvailable,qualificationId:qualification.id,baseTerms,...parties,templates,terms,
  prior:{custodyId:held.id,deliveredAt:held.deliveredAt.toISOString(),handoverId:s.deliveryHandoverId,assignmentId:s.assignmentId,model:car.brand+' '+car.model,
   year:prior.modelYear,lessorName:prior.lessorName,lessorId:prior.lessorId,vehicleId:car.id,vin:held.vin,plate:car.plateNumber},
  stock,manifest:m,returnPlan:s.returnPlan,...(returnBasis?{returnBasis}:{}),quoteHash:s.quote.quoteHash,evidence:s.evidence};
}
export type DesignationSource=Awaited<ReturnType<typeof buildSigningSource>>;
export function unchangedSource(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_DESIGNATION_SIGNING_CHANGED','本次签署依据已有变化，请核对实车、查收版本、费用主体及预留期');
}

export async function readSigningSource(tx:Tx,id:string,now:Date,currentDisclosure?:Disclosure){
 const signing=await tx.luxuryBlindBoxDesignationSigning.findUnique({where:{id},include:{receipt:true}});
 ensure(signing,404,'NOT_FOUND','找不到本次换车签署资料');
 const f=signing.source as unknown as DesignationSource;
 unchangedSource(f?.kind==='R4_DESIGNATION_SIGNING'&&f.receiptId===signing.receiptId&&f.offerId===signing.offerId&&canonicalHash(f)===signing.sourceHash);
 const d=currentDisclosure??await readDesignationDisclosure(tx,f,{customerId:f.customerId,appId:f.appId},now);
 unchangedSource(d.row.id===f.offerId&&d.row.orderId===f.orderId&&d.row.designationId===f.designationId&&d.row.customerId===f.customerId&&
  d.row.designation.appId===f.appId&&d.row.expiresAt>now&&d.receipt?.id===f.receiptId&&d.fingerprint===f.fingerprint);
 const current=await buildSigningSource(tx,d,checkedFeeTerms(f.terms,d.manifest),now);
 unchangedSource(canonicalHash(current)===signing.sourceHash);
 return current;
}

export async function registerSigning(tx:Tx,scope:DesignationScope,actor:{id:string;role:string;authVersion?:number},raw:unknown){
 const input=signingTerms.parse(raw);
 await requireCurrentStaff(tx,actor,'electronic-documents',true);
 return archiveCommand(tx,actor,scope.offerId,'BLIND_BOX_DESIGNATION_TERMS',{...input,...scope},async()=>{
  const now=new Date();
  const d=await readDesignationDisclosure(tx,scope,null,now);
  ensure(input.fingerprint===d.fingerprint&&input.offerRevision===d.row.revision,409,
   'BLIND_BOX_DESIGNATION_DISCLOSURE_CHANGED','实车或查收版本有变化，请刷新');
  ensure(!await tx.luxuryBlindBoxDesignationSigning.findUnique({where:{offerId:scope.offerId}}),
   409,'BLIND_BOX_DESIGNATION_SIGNING_EXISTS','该报价已有签署资料，请刷新查看');
  const source=await buildSigningSource(tx,d,checkedFeeTerms(input,d.manifest),now);
  const sourceHash=canonicalHash(source);
  const row=await tx.luxuryBlindBoxDesignationSigning.create({data:{offerId:scope.offerId,receiptId:source.receiptId,createdBy:actor.id,
   source:JSON.parse(JSON.stringify(source)),sourceHash,createdAt:now}});
  await audit(tx,actor.id,'BLIND_BOX_DESIGNATION_SIGNING_CREATED','luxury-blind-box-designation-offers',scope.offerId,{signingId:row.id,sourceHash});
  return {offerId:scope.offerId,signing:{id:row.id}};
 });
}
