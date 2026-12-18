import {hasMainCarBundle} from '../luxury-maincar/document-edition';
import {assertMainCarSnapshot,sceneScopeForDocument} from '../luxury-maincar/policy';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {loadElectronicArchiveProof} from '../electronic-documents/archive';
import {electronicPlatformParty} from '../electronic-documents/initial-terms';
import type {ElectronicPreparationContext} from '../electronic-documents/prepare';
import {requireScenarioLegSource,type ScenarioLegSource} from './source';
import {agreedPeriod,luxuryTermMatches} from '../partners/luxury-authority';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {sceneSigningScopeSupported,sceneTemplateFor,sceneTemplateType} from './scene-template';
import {sceneBody} from './fulfillment-template';
import {sceneForm} from '../luxury-maincar/r4-form';
import {sceneDailyRentPricingRule} from './pricing-types';

function dailyRentPricingSources(s:any){
 if(s.price.pricingRule!==sceneDailyRentPricingRule)return undefined;
 return {mainMonthlyFen:s.mainMonthlyFen,sceneMonthlyFen:s.sceneMonthlyFen,sceneProductVersionId:s.sceneProductVersionId};
}

function scenarioAgreementScope(source:ScenarioLegSource){
 const {s,order,booking}=source;
 const scene=s.candidates.find((c:any)=>c.role==='OUTBOUND');
 ensure(scene&&sceneSigningScopeSupported(s,order.finalPlanSnapshot.partiesSnapshot),409,'SCENE_PARTY_SCOPE_REQUIRED','当前协议须由同时承接主驾及场景车的真实出租方签署');
 ensure(assertMainCarSnapshot(booking.mainCarSnapshotJson).snapshotHash===booking.mainCarSnapshotHash&&s.mainCarSnapshotHash===booking.mainCarSnapshotHash&&s.price.returnDisposition===booking.returnDisposition,409,'SCENE_AGREEMENT_SCOPE_CHANGED');
 ensure(s.template?.schema===sceneTemplateFor(booking.mainCarSnapshotJson),409,'SCENE_TEMPLATE_REQUIRED','场景正文须对应本单已签主驾规则');
 const frozenDocuments=order.finalPlanSnapshot.mainCarContractSource?.documents;
 if(hasMainCarBundle(booking.mainCarSnapshotJson.documentRelease)){
  ensure(frozenDocuments?.M02?.id===s.template.documentId&&frozenDocuments.M02.version===s.template.version&&
   frozenDocuments.M02.contentHash===s.template.contentHash,409,'SCENE_TEMPLATE_REQUIRED','场景单须引用本合同签约时冻结的 M02 正文');
 }
 const amendment=s.luxuryFulfillmentAmendment?{luxuryFulfillmentAmendment:s.luxuryFulfillmentAmendment,extensionCharge:s.extensionCharge,replacementPromise:s.replacementPromise,previousReturnAt:s.previousReturnAt,retainedVehicle:s.targetVehicleIdentification,originalAssignmentId:s.originalAssignmentId,priorTermsVersionId:s.priorTermsVersionId,priorTermsHash:s.priorTermsHash,outboundContractId:s.outboundContractId,outboundArchiveVersionId:s.outboundArchiveVersionId,reasonNote:s.reasonNote}:{};
 const pricingSources=dailyRentPricingSources(s);
 return {...(s.serviceScope==='SEGMENT'?{serviceScope:s.serviceScope,termsSourceId:s.termsSourceId,termsSourceHash:s.termsSourceHash}:{}),...amendment,...(s.r4Disclosure?{r4Disclosure:s.r4Disclosure}:{}),scenarioId:booking.id,orderId:order.id,customerId:order.customerId,mainOwnerId:s.mainOwnerId,sceneOwnerId:scene.ownerId,sceneSnapshotHash:s.sceneSnapshotHash,mainCarSnapshotHash:s.mainCarSnapshotHash,startAt:s.startAt,endAt:s.endAt,address:s.address,price:s.price,rule:s.rule,...(pricingSources?{pricingSources}:{}),template:{...(s.template.schema!==sceneTemplateType?{schema:s.template.schema}:{}),documentId:s.template.documentId,version:s.template.version,contentHash:s.template.contentHash,mainOwnerId:s.mainOwnerId,sceneOwnerId:scene.ownerId}};
}

export async function verifyScenarioVehicleAuthority(tx:any,candidate:any,startDate:string,actual?:{startsAt:Date;endsAt:Date}){
 const frozen=candidate.lessorSnapshot,vehicle=await tx.vehicle.findUnique({where:{id:candidate.vehicleId},include:{modelDefinition:true}});
 ensure(vehicle&&vehicle.vin===candidate.vin&&vehicle.modelDefinitionId===candidate.modelDefinitionId&&vehicle.modelDefinition?.modelYear===candidate.modelYear,409,'SCENE_TARGET_CHANGED');
 const range={startDate,endDate:frozen.leaseRange.endDate};
 const agreement=await readLuxuryAgreementSnapshot(tx,candidate.vehicleId,range,actual??agreedPeriod(frozen)),owner=await tx.vehicleOwner.findUnique({where:{id:frozen.ownerId}});
 ensure(agreement&&luxuryTermMatches(agreement,frozen)&&agreement.ownerId===frozen.ownerId&&agreement.agreementId===frozen.agreementId&&agreement.agreementVersionId===frozen.agreementVersionId&&agreement.contentHash===frozen.agreementHash&&agreement.partnerRateBps===frozen.partnerRateBps&&owner?.name===frozen.name&&owner.subjectType===frozen.subjectType&&owner.creditCode===frozen.creditCode&&owner.status!=='SUSPENDED',409,'SCENE_AUTHORIZATION_CHANGED');
 if(agreement.luxuryTerm){
  const binding=await tx.partnerAgreementVehicle.findUnique({where:{vehicleId:candidate.vehicleId}});
  ensure(binding?.revision===frozen.bindingRevision&&frozen.authorityPeriod&&frozen.vehicleId===candidate.vehicleId,409,'SCENE_AUTHORIZATION_CHANGED');
 }
}
export async function scenarioPreparation(tx:any,id:string):Promise<ElectronicPreparationContext>{
 const c=await tx.orderChange.findUnique({where:{id},select:{kind:true}}),amendment=c?.kind==='LUXURY_SCENE_AMENDMENT';
 const source=amendment?await(await import('./amendment-proof')).requireSceneAmendmentSource(tx,id):await requireScenarioLegSource(tx,id),{change,order,q,s,booking}=source;
 if(amendment)await(await import('./amendment-service')).verifyLiveAmendment(tx,source);
 ensure(s.agreementMode==='OWN_SIGNED'&&order.status==='ACTIVE'&&q.status==='CONFIRMED'&&q.confirmedAt&&change.status==='AWAITING_SIGNATURE',409,'SCENE_CONFIRMATION_REQUIRED');
 const sceneAgreement=scenarioAgreementScope(source),template=await tx.legalDocument.findUnique({where:{id:s.template.documentId}});
 sceneBody(template,'VEHICLE_SWAP',sceneAgreement.template);
 for(const candidate of s.candidates)await verifyScenarioVehicleAuthority(tx,candidate,candidate.lessorSnapshot.leaseRange.startDate);
 const customer=await tx.customer.findUniqueOrThrow({where:{id:order.customerId}}),owner=await tx.vehicleOwner.findUniqueOrThrow({where:{id:s.mainOwnerId}}),platform=await electronicPlatformParty(tx);
 const parties=[{role:'CUSTOMER',partyId:customer.id,name:customer.name,subjectType:'INDIVIDUAL'},{role:'OWNER',partyId:owner.id,name:owner.name,subjectType:owner.subjectType,creditCode:owner.creditCode},{...platform,creditCode:(await tx.vehicleOwner.findUniqueOrThrow({where:{id:platform.partyId}})).creditCode}];
 ensure(parties.every(p=>order.finalPlanSnapshot.partiesSnapshot.some((o:any)=>o.role===p.role&&o.partyId===p.partyId&&o.subjectType===p.subjectType)),409,'ELECTRONIC_PARTIES_MISMATCH');
 const money=(n:number)=>(n/100).toFixed(2)+' 元';
 const r4=hasMainCarBundle(booking.mainCarSnapshotJson.documentRelease);
 const dailyRentRows=s.price.pricingRule===sceneDailyRentPricingRule?[
  {label:'场景车执行月费',value:money(s.sceneMonthlyFen)},
  {label:'场景车临租日价',value:money(s.price.sceneDailyRentFen)},
  {label:'主驾日抵扣',value:money(s.price.mainDailyCreditFen)},
  {label:'每日补差',value:money(s.price.dailyUpgradeFen)},
  {label:'计费天数',value:String(s.price.chargeDays)},
  {label:'本次补差',value:money(s.price.upgradeFen)},
 ]:[{label:'升级费',value:money(s.price.upgradeFen)}];
 const pin=s.luxuryFulfillmentAmendment;
 const when=(ms:number)=>new Date(ms).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间）';
 const rows=amendment?[
  {label:'调整原因',value:s.reasonNote},{label:'继续在用的实车',value:s.targetVehicleIdentification},{label:'原出程合同及签署档案',value:s.outboundContractId+' / '+s.outboundArchiveVersionId},{label:'原约定恢复时间',value:when(s.previousReturnAt)},
  ...(pin.kind==='RETURN_EXTENSION'?[
   {label:'新约定恢复或归还时间',value:when(pin.returnAt)},{label:'结束安排',value:pin.returnAt===+booking.serviceEndAt?'到期直接归还场景车并结算':'按原主驾车型及年款标准恢复'},
   {label:'延期计费期间',value:when(s.extensionCharge.fromAt)+' 至 '+when(s.extensionCharge.toAt)},{label:'延期每日升级差额及总额',value:money(pin.dailyUpgradeFen)+' / 日，合计 '+money(s.extensionCharge.amountFen)},
   {label:'生效约定',value:'以三方完成签署并经核验归档时生效。计费开始后才完成归档的有偿延期须重新议定。此前已发生的逾期责任按原约定核算。'}
  ]:[{label:'新主驾车型、年款与车况',value:s.replacementPromise.models.map((m:any)=>[m.brand,m.name,m.modelYear].join(' ')).join('、')+'；'+s.replacementPromise.conditionStandard},{label:'新主驾特殊限制',value:s.replacementPromise.specialRestrictions},...sceneScopeForDocument(s.replacementPromise.sceneModels),{label:'新主驾商品版本',value:s.replacementPromise.offerVersionId+' / '+s.replacementPromise.snapshotHash},{label:'生效约定',value:'从三方完成签署并经核验归档时，当前实车成为主驾车，原恢复安排终止。此前已发生的责任按原约定核算。'}]),
  {label:'原订阅约定',value:'原订阅月费 '+money(s.mainMonthlyFen)+(s.serviceScope==='SEGMENT'?'，原保证金、年度资格及本段月度里程权益延续。':'，原保证金、剩余订阅期间及季度里程权益延续。')},{label:'出租方身份',value:owner.name+' 同时作为主驾和场景车的实际出租方'}
 ]:[{label:'预约期间',value:s.startAt+' 至 '+s.endAt},{label:'交接地址',value:s.address},{label:'当前车',value:s.oldVehicleIdentification},{label:'目标车',value:s.targetVehicleIdentification},{label:'结束安排',value:booking.returnDisposition==='RESTORE_MAINCAR'?'按约定恢复主驾':booking.returnDisposition==='END_SEGMENT'?'场景车归还并结束本段，年度资格保留':'场景车到期最终归还'},{label:'主驾车型及年款标准',value:booking.mainCarSnapshotJson.models.map((m:any)=>[m.brand,m.name,m.modelYear].join(' ')).join('、')},{label:'主驾车况约定',value:booking.mainCarSnapshotJson.conditionStandard},{label:'主驾特殊限制',value:booking.mainCarSnapshotJson.specialRestrictions},{label:'出租方身份',value:owner.name+' 同时作为主驾和场景车的实际出租方'},{label:'主驾月租',value:money(s.mainMonthlyFen)},{label:'服务费',value:money(s.price.serviceFeeFen)},...dailyRentRows,{label:'运输费',value:money(s.price.transportFen)},{label:'整次合计',value:money(s.price.totalFen)}];
 return {kind:'VEHICLE_SWAP',archiveKind:'ORDER_AMENDMENT',subjectType:'ORDER_CHANGE_QUOTE',subjectId:q.id,orderId:order.id,customerId:order.customerId,ownerId:owner.id,revision:change.revision,contract:q.contract,businessHash:q.commercialHash,parties:parties as ElectronicPreparationContext['parties'],templateId:s.template.documentId,templateHash:s.template.contentHash,context:{kind:'VEHICLE_SWAP',signaturePolicy:'MANUAL_ONLY',orderId:order.id,platformSubjectId:platform.partyId,cooperationVersionId:s.targetLessorSnapshot.agreementVersionId,vehicleIds:[...new Set<string>([source.assignment.vehicleId,...s.candidates.map((c:any)=>c.vehicleId)])]},scope:{sceneAgreement,...(r4?(!amendment&&booking.reason==='CUSTOMER_SCENE'?{mainCarR4Form:await sceneForm(tx,source)}:{otherMainCarScene:true}):{}),...(amendment?{luxuryFulfillmentAmendment:pin}:{}),changeId:id,quoteId:q.id,quoteRevision:q.revision,originalArchiveVersionId:change.originalArchiveVersionId},sections:[{title:amendment?'在用场景车辆补充约定':r4?'主驾场景换用确认单':'本次场景用车约定',rows}],variables:r4?{contractDepositFen:String(booking.mainCarSnapshotJson.depositAmount)}:{}};
}

export function assertScenarioContractFileBinding(contract:any,version:any,template:{documentId:string;version:number}){
 ensure(contract?.documentId===template.documentId&&contract.templateVersion===template.version&&version?.templateId===template.documentId&&version.templateVersion===template.version&&!!version.sourceFileId&&contract.sourceFileId===version.sourceFileId&&contract.offlineArchiveId===version.archiveId,409,'SCENE_AGREEMENT_SCOPE_CHANGED','签署合同须引用已确认正文及实际归档源文件');
}
export async function requireScenarioAgreement(tx:any,src:ScenarioLegSource,activating=false){
 const {q,s,change,order}=src;
 ensure(q.confirmedAt&&q.status==='CONFIRMED',409,'SCENE_CONFIRMATION_REQUIRED');
 const inherited=s.agreementMode==='INHERITED_OUTBOUND';
 ensure(inherited?change.leg==='RETURN'&&!q.contract:s.agreementMode==='OWN_SIGNED',409,'SCENE_AGREEMENT_SCOPE_CHANGED');
 const signed=inherited?await requireScenarioLegSource(tx,src.outbound.changeId):src;
 const scope=scenarioAgreementScope(src),signedScope=scenarioAgreementScope(signed);
 ensure(canonicalHash(scope)===canonicalHash(signedScope),409,'SCENE_OWN_SIGNATURE_REQUIRED','主体、收费或恢复约定变更须另行签署');
 const contract=signed.q.contract,task=contract?.electronicTask;
 ensure(contract?.kind==='AMENDMENT'&&contract.orderId===order.id&&contract.customerId===order.customerId&&contract.executionMode==='ELECTRONIC'&&contract.delayQuoteId===signed.q.id&&contract.documentHash===signed.q.commercialHash&&task?.kind==='VEHICLE_SWAP'&&task.ownerId===scope.mainOwnerId&&task.orderId===order.id&&task.customerId===order.customerId&&!task.withdrawnAt&&!task.retiredAt,409,'SCENE_AGREEMENT_REQUIRED');
 const v=await tx.archiveVersion.findUnique({where:{id:task.archiveVersionId},include:{archive:true}}),a=v?.archive,ss=v?.scopeSnapshot;
 ensure(a?.kind==='ORDER_AMENDMENT'&&a.orderId===order.id&&a.subjectType==='ORDER_CHANGE_QUOTE'&&a.subjectId===signed.q.id&&a.quoteId===signed.q.id&&a.ownerId===scope.mainOwnerId&&a.currentApprovedVersionId===v.id&&ss?.quoteId===signed.q.id&&ss.changeId===signed.change.id&&ss.quoteRevision===signed.q.revision&&ss.originalArchiveVersionId===change.originalArchiveVersionId&&canonicalHash(ss.sceneAgreement)===canonicalHash(scope)&&ss.templateHash===scope.template.contentHash&&v.templateId===scope.template.documentId&&v.templateVersion===scope.template.version&&v.businessSnapshotHash===signed.q.commercialHash&&(!signed.q.approvedArchiveVersionId||signed.q.approvedArchiveVersionId===v.id),409,'SCENE_AGREEMENT_SCOPE_CHANGED');
 if(s.luxuryFulfillmentAmendment)ensure(canonicalHash(ss.luxuryFulfillmentAmendment)===canonicalHash(s.luxuryFulfillmentAmendment),409,'SCENE_AMENDMENT_SOURCE');
 assertScenarioContractFileBinding(contract,v,scope.template);
 const proof=await loadElectronicArchiveProof(tx,v.id),expected=order.finalPlanSnapshot.partiesSnapshot;
 ensure(proof&&task.contractId===contract.id&&proof.sourceFile.id===contract.sourceFileId&&proof.taskId===task.id&&proof.kind==='VEHICLE_SWAP'&&proof.businessHash===signed.q.commercialHash&&proof.parties.length===3&&proof.parties.every(p=>p.mode==='MANUAL'&&expected.some((e:any)=>e.role===p.role&&e.partyId===p.subjectId)),409,'SCENE_AGREEMENT_REQUIRED');
 if(!activating)ensure(contract.status==='SIGNED'&&contract.signedFileId===proof.finalFile.id&&signed.q.approvedArchiveVersionId===v.id,409,'SCENE_AGREEMENT_REQUIRED');
 if(inherited)ensure(s.agreementProof?.contractId===contract.id&&s.agreementProof.archiveVersionId===v.id&&s.agreementProof.scopeHash===canonicalHash(scope)&&q.approvedArchiveVersionId===v.id,409,'SCENE_INHERITANCE_CHANGED');
 return {mode:'ELECTRONIC' as const,archiveId:a.id,quoteId:q.id,quoteRevision:q.revision,commercialHash:q.commercialHash,fileManifestHash:v.fileManifestHash,contractId:contract.id,archiveVersionId:v.id,scopeHash:canonicalHash(scope),taskId:task.id,finalFileId:proof.finalFile.id};
}
