import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {canonicalHash} from '../customers/types';
import {luxuryAppId} from '../business-scope/policy';
import {NINDA_PLATFORM_LEGAL_ENTITY} from '../common/platform-legal-entity';
import {lessorIdentityHash} from '../owner-signing/lessor';
import {requireDrawNotice} from './draw-notice';
import {confirmCustomerProfileSnapshot} from '../customers/profile';
import {requireCurrentQualification} from '../customers/qualifications';
import type {ElectronicSection} from '../electronic-documents/print';
import {approvedBlindBoxDocument,parseBlindBoxPackageSnapshot,type BlindBoxPackageSnapshot} from './package-policy';
import {blindBoxKind,blindBoxReservationOrderSource,type BlindBoxReservation} from './reservations';
import {buildBlindBoxInitialQuote} from './initial-policy';
import {flexRule,flexTerms} from './flex-policy';
import {blindBoxR4RuleVersion} from './r4-documents';
import type {SigningContext} from '../electronic-documents/types';

export type BlindBoxSubscriptionTemplate=BlindBoxPackageSnapshot['documents']['subscription'];
type SourceOrder={id:string;customerId:string;applicationId:string;originAppId?:string|null;businessKind?:string|null;contractMode:string;finalPlanSnapshot:unknown};
const same=(left:unknown,right:unknown)=>canonicalHash(left??null)===canonicalHash(right??null);

export function blindBoxInitialOrder(order:{businessKind?:string|null;finalPlanSnapshot?:unknown}|null|undefined){
 const plan=order?.finalPlanSnapshot as Record<string,unknown>|undefined;
 const isBlindBox=order?.businessKind===blindBoxKind;
 ensure(isBlindBox===!!(plan?.blindBoxReservation||plan?.blindBoxQuote||plan?.blindBoxPackageSnapshot),409,
  'BLIND_BOX_ORDER_SOURCE','盲盒订单类型与冻结来源不一致');
 return isBlindBox;
}

export function frozenBlindBoxSigningSource(order:SourceOrder,reservation:BlindBoxReservation){
 const plan=order.finalPlanSnapshot as any,quote=plan?.blindBoxQuote,lessor=plan?.lessorSnapshot,expected=plan?.partiesSnapshot;
 const reservationSource=blindBoxReservationOrderSource(reservation);
 ensure(blindBoxInitialOrder(order)&&order.contractMode==='ELECTRONIC'&&order.originAppId===luxuryAppId&&
  reservation.appId===luxuryAppId&&reservation.orderId===order.id&&reservation.customerId===order.customerId&&
  same(plan?.blindBoxReservation,reservationSource)&&typeof quote?.requestId==='string'&&quote.requestId&&quote.reservationId===reservation.id&&
  quote.packageHash===reservation.packageHash&&quote.startsAt===reservationSource.startsAt&&quote.endsAt===reservationSource.endsAt&&
  quote.expiresAt===reservation.expiresAt.toISOString()&&quote.segmentMonths===reservation.segmentMonths&&
  Number.isSafeInteger(quote.reservationRevision)&&quote.reservationRevision>=0&&quote.reservationRevision<reservation.revision&&
  plan.commercialHash===canonicalHash(quote),
  409,'BLIND_BOX_ORDER_SOURCE','订单未绑定本人确认的盲盒预留和报价版本');
 const pkg=parseBlindBoxPackageSnapshot(plan.blindBoxPackageSnapshot),template=pkg.documents.subscription,supply=reservation.supplySnapshot;
 ensure(pkg.snapshotHash===reservation.packageHash&&same(pkg,reservation.packageSnapshot)&&
  plan.monthlyFeeAmount===pkg.monthlyFen&&plan.depositAmount===pkg.depositFen&&plan.months===reservation.segmentMonths&&
  plan.mileagePerMonthKm===pkg.kilometersPerMonth&&plan.excessMileagePriceAmount===pkg.excessMileageFen&&
  lessor?.mode==='SIMPLE_AGREEMENT'&&lessor.executionMode==='ELECTRONIC'&&lessor.ownerId===supply.lessorId&&lessor.name===supply.lessorName&&
  lessor.vehicleId===reservation.vehicleId&&lessor.agreementVersionId===supply.agreementVersionId&&lessor.agreementHash===supply.agreementHash&&
  lessor.templateId===template.id&&lessor.templateVersion===template.version&&/^[a-f0-9]{64}$/.test(lessor.templateHash)&&
  quote.lessorHash===canonicalHash(lessor),
  409,'BLIND_BOX_ORDER_SOURCE','订阅费用、履约主体或正文版本与冻结报价不一致');
 const customer=expected?.find?.((party:any)=>party.role==='CUSTOMER');
 const owner=expected?.find?.((party:any)=>party.role==='OWNER');
 const platform=expected?.find?.((party:any)=>party.role==='PLATFORM');
 ensure(Array.isArray(expected)&&expected.length===3&&customer?.partyId===order.customerId&&customer.subjectType==='INDIVIDUAL'&&customer.name?.trim()&&
  owner?.partyId===lessor.ownerId&&owner.name===lessor.name&&owner.subjectType===lessor.subjectType&&['INDIVIDUAL','ENTERPRISE'].includes(owner.subjectType)&&
  platform?.partyId&&platform.name===NINDA_PLATFORM_LEGAL_ENTITY&&platform.subjectType==='ENTERPRISE'&&
  new Set(expected.map(party=>party.partyId)).size===3&&quote.partiesHash===canonicalHash(expected),
  409,'ELECTRONIC_PARTIES_MISMATCH','盲盒订阅的已确认三方签署主体不完整或已变更');
 const consent=plan.ownerDataConsent,notice=lessor.sharingNotice,acceptedAt=Date.parse(consent?.acceptedAt);
 ensure(notice?.content&&notice.contentHash===hash(notice.content)&&consent?.customerId===order.customerId&&consent.ownerId===owner.partyId&&
  Number.isFinite(acceptedAt)&&acceptedAt<+reservation.expiresAt&&consent.lessorHash===lessorIdentityHash(lessor)&&same(consent.notice,notice),
  409,'OWNER_SHARING_CONSENT','须核对客户对本单签约出租方资料提供的同意');
 const quotedReservation={...reservation,status:'HELD' as const,orderId:null,allocationId:null,revision:quote.reservationRevision};
 const reconstructed=buildBlindBoxInitialQuote({...quotedReservation,id:quote.requestId},quotedReservation,new Date(acceptedAt),{
  lessorName:owner.name,platformName:platform.name,lessorHash:quote.lessorHash,partiesHash:quote.partiesHash,sharingNotice:notice,orderTerms:quote.orderTerms,
 });
 ensure(same(quote,reconstructed),409,'BLIND_BOX_ORDER_SOURCE','订单与客户确认的盲盒金额或订阅条件不一致');
 return {
  reservationId:reservation.id,poolVersionId:reservation.poolVersionId,packageHash:pkg.snapshotHash,ruleVersionId:pkg.ruleVersionId,
  startsAt:reservationSource.startsAt,endsAt:reservationSource.endsAt,expiresAt:quote.expiresAt,segmentMonths:reservation.segmentMonths,
  lessorHash:quote.lessorHash as string,partiesHash:quote.partiesHash as string,template,templateHash:lessor.templateHash as string,
  ...(pkg.ruleVersionId===blindBoxR4RuleVersion||pkg.ruleVersionId===flexRule?{printFacts:{
   terms:reconstructed.orderTerms!,orderId:order.id,ruleVersionId:pkg.ruleVersionId,poolVersionId:reservation.poolVersionId,packageName:pkg.name,packageVersion:pkg.version,
   depositFen:pkg.depositFen,segmentRentFen:reconstructed.segmentRentFen,segmentMonths:quote.segmentMonths,kilometersPerMonth:pkg.kilometersPerMonth,
   startsAt:quote.startsAt,expiresAt:quote.expiresAt,ownerAddress:lessor.address,ownerContact:lessor.phone,
  },baseAttachments:{
   drawRules:pkg.documents.drawRules!,handoverRules:pkg.documents.handoverRules!,
  }}:{}),
 };
}

async function requireConfirmedBlindBoxQuote(tx:any,order:SourceOrder){
 const {blindBoxQuote:quote,commercialHash}=order.finalPlanSnapshot as any;
 const request=await tx.luxuryBlindBoxRequest.findFirst({
  where:{id:quote.requestId,appId:luxuryAppId,customerId:order.customerId,applicationId:order.applicationId,reservationId:quote.reservationId,status:'CONFIRMED'},
  select:{quoteHash:true,quote:true,consents:true},
 });
 ensure(request?.quoteHash===commercialHash&&same(request.quote,quote),409,'BLIND_BOX_ORDER_SOURCE','缺少本单客户已确认的盲盒报价');
 return request.consents;
}

export async function readBlindBoxSigningSource(tx:any,order:SourceOrder){
 const {blindBoxReservationStore}=await import('./reservations-store');
 const plan=order.finalPlanSnapshot as any;
 ensure(typeof plan?.blindBoxReservation?.id==='string',409,'BLIND_BOX_ORDER_SOURCE','缺少盲盒预留来源');
 const row=await blindBoxReservationStore(tx).readReservation(plan.blindBoxReservation.id);
 ensure(row,409,'BLIND_BOX_ORDER_SOURCE','缺少订单绑定的盲盒预留');
 const source=frozenBlindBoxSigningSource(order,row);
 await requireConfirmedBlindBoxQuote(tx,order);
 const document=await tx.legalDocument.findUnique({where:{id:source.template.id}});
 // A replacement template never rewrites the source of an already archived signature.
 const body=blindBoxSubscriptionDocumentBody(document,source.template);
 ensure(hash(body)===source.templateHash,409,'BLIND_BOX_SUBSCRIPTION_TEMPLATE_CHANGED','盲盒订阅冻结正文摘要不一致');
 return source;
}

export async function currentBlindBoxSigningSource(tx:any,order:SourceOrder&{status:string},now=new Date()){
 const plan=order.finalPlanSnapshot as any;
 ensure(order.originAppId===luxuryAppId&&typeof plan?.blindBoxReservation?.id==='string'&&
  ['AWAITING_CONTRACT_REVIEW','AWAITING_SIGNATURE','AWAITING_PAYMENT'].includes(order.status),
  409,'BLIND_BOX_ORDER_SOURCE','本单当前阶段不可办理盲盒订阅签署');
 const {blindBoxReservationStore}=await import('./reservations-store');
 const store=blindBoxReservationStore(tx);
 const row=await store.lockReservation(plan.blindBoxReservation.id,{customerId:order.customerId,appId:luxuryAppId});
 ensure(row?.status==='HELD'&&now<row.expiresAt&&now<row.startsAt&&row.revision===plan.blindBoxQuote?.reservationRevision+1,
  409,'BLIND_BOX_RESERVATION_CLOSED','盲盒预留已截止或发生变化，请联系运营核对');
 const source=frozenBlindBoxSigningSource(order,row);
 ensure(await store.verifyOrderSource(row,order.id),409,'BLIND_BOX_ORDER_SOURCE','订单、申请和已预留车辆不一致');
 await store.requireHeldStock(row,now);
 const binding=await tx.partnerAgreementVehicle.findUnique({where:{vehicleId:row.vehicleId},select:{revision:true}});
 ensure(binding?.revision===plan.lessorSnapshot.bindingRevision,409,'OWNER_LESSOR_CHANGED','订阅出租方合作绑定已发生变化');
 const requestConsents=await requireConfirmedBlindBoxQuote(tx,order);
 const template=await tx.legalDocument.findUnique({where:{id:source.template.id}});
 const body=blindBoxSubscriptionDocumentBody(template,source.template,now);
 ensure(hash(body)===source.templateHash,409,'BLIND_BOX_SUBSCRIPTION_TEMPLATE_CHANGED','盲盒订阅冻结正文摘要不一致');
 const identity=await tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:order.customerId,appId:luxuryAppId}},select:{id:true}});
 ensure(identity,409,'BLIND_BOX_ORDER_SOURCE','客户豪车小程序身份绑定已变化');
 await requireDrawNotice(tx,order.customerId,requestConsents,row.ruleVersionId);
 const frozenNotice=plan.lessorSnapshot.sharingNotice;
 const notice=await tx.legalDocument.findUnique({where:{id:frozenNotice.id}});
 ensure(notice?.type==='owner-data-sharing'&&['PUBLISHED','RETIRED'].includes(notice.status)&&notice.version===frozenNotice.version&&
  notice.title===frozenNotice.title&&hash(notice.content)===frozenNotice.templateHash&&
  notice.confirmedBy&&notice.confirmedAt&&notice.publishedAt&&notice.confirmedAt<=notice.publishedAt&&notice.publishedAt<=now,
  409,'OWNER_SHARING_CONSENT','已确认的出租方资料告知版本已变更');
 ensure(plan.customerProfileSnapshot,409,'CUSTOMER_PROFILE_CHANGED','本单缺少已确认的客户资料');
 await confirmCustomerProfileSnapshot(tx,order.customerId,plan.customerProfileSnapshot);
 const risk=plan.riskSnapshot;
 ensure(risk?.applicationId===order.applicationId&&risk.customerId===order.customerId&&risk.commercialHash===plan.commercialHash&&risk.qualificationId,
  409,'CUSTOMER_QUALIFICATION_REQUIRED','本单缺少已核验的资格资料来源');
 const qualification=await requireCurrentQualification(tx,order.customerId,risk.qualificationId,now);
 ensure(qualification.revision===risk.qualificationRevision,409,'CUSTOMER_QUALIFICATION_REQUIRED','客户资格资料已变化，请核对本单审核');
 return {source,packageSnapshot:row.packageSnapshot};
}

type FrozenSource=ReturnType<typeof frozenBlindBoxSigningSource>;
export function blindBoxSigningContext(order:SourceOrder):SigningContext{
 const plan=order.finalPlanSnapshot as any;
 return {kind:'SUBSCRIPTION',orderId:order.id,platformSubjectId:plan.partiesSnapshot.find((p:any)=>p.role==='PLATFORM').partyId,
  cooperationVersionId:plan.lessorSnapshot.agreementVersionId,vehicleIds:[],signaturePolicy:'MANUAL_ONLY',blindBoxSubscription:true};
}

export function assertBlindBoxSubscriptionArchive(order:SourceOrder,source:FrozenSource,version:any,contract:any){
 const scope=version?.scopeSnapshot,plan=order.finalPlanSnapshot as any;
 const parties=version?.partiesSnapshot;
 ensure(scope?.sourceKind==='BLIND_BOX_SUBSCRIPTION'&&same(scope.blindBoxSubscription,source)&&same(scope.electronicContext,blindBoxSigningContext(order))&&
  !scope.v31Sources&&!scope.mainCarSource&&!scope.sceneAgreement&&!scope.vehicleFacts&&!scope.vehicleId&&
  Array.isArray(parties)&&parties.length===3&&plan.partiesSnapshot.every((expected:any)=>parties.some(actual=>
   actual?.role===expected.role&&actual.partyId===expected.partyId&&actual.subjectType===expected.subjectType&&actual.name===expected.name))&&
  scope.lessorHash===source.lessorHash&&scope.templateHash===source.templateHash&&
  version.templateId===source.template.id&&version.templateVersion===source.template.version&&version.businessSnapshotHash===plan.commercialHash&&
  contract?.orderId===order.id&&contract.customerId===order.customerId&&contract.kind==='SUBSCRIPTION'&&contract.executionMode==='ELECTRONIC'&&
  contract.documentId===source.template.id&&contract.templateVersion===source.template.version&&contract.documentHash===plan.commercialHash,
  409,'BLIND_BOX_SUBSCRIPTION_ARCHIVE_MISMATCH','盲盒订阅签署文书与已确认的专用文书、签约三方或预留档期不一致');
}

export function blindBoxSubscriptionDocumentBody(
 document:Parameters<typeof approvedBlindBoxDocument>[0],frozen:BlindBoxSubscriptionTemplate|undefined,now=new Date(),
){
 const approved=approvedBlindBoxDocument(document?.status==='RETIRED'?{...document,status:'PUBLISHED'}:document,'subscription',now);
 ensure(document&&frozen&&approved&&approved.id===frozen.id&&approved.type===frozen.type&&
  approved.version===frozen.version&&approved.contentHash===frozen.contentHash,
  409,'BLIND_BOX_SUBSCRIPTION_TEMPLATE_CHANGED','盲盒订阅须使用订单冻结且已审定启用的专用正文');
 return document.content;
}

const yuan=(fen:number)=>(fen/100).toFixed(2)+' 元';
const shanghai=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hourCycle:'h23'});

export function blindBoxSubscriptionSections(
 snapshot:BlindBoxPackageSnapshot,window:{startsAt:string;endsAt:string;segmentMonths:number},
):ElectronicSection[]{
 const flex=snapshot.ruleVersionId===flexRule?flexTerms(window.segmentMonths):null;
 const scarce=new Set(snapshot.poolMappings.filter(row=>row.scarce).map(row=>row.groupKey));
 return [
  {title:flex?'抽卡订阅周期与首期费用':'订阅价格与首段档期',rows:[
   {label:'订阅包',value:`${snapshot.name}（第 ${snapshot.version} 版）`},
   {label:'包月费',value:yuan(snapshot.monthlyFen)},
   {label:'保证金',value:yuan(snapshot.depositFen)},
   ...(flex?[
    {label:'订阅周期',value:`${flex.subscriptionMonths} 个月，共 ${flex.entitlementDays} 天`},
    {label:'使用有效期',value:`首次实际交付起 ${flex.validityMonths} 个月，暂停不顺延`},
    {label:'首车预留（北京时间）',value:`${shanghai.format(new Date(window.startsAt))} 至 ${shanghai.format(new Date(window.endsAt))}`},
    {label:'签约应付',value:`首月 ${yuan(snapshot.monthlyFen)}，含保证金合计 ${yuan(snapshot.monthlyFen+snapshot.depositFen)}`},
    {label:'最低付费承诺',value:`3 个累计计费月，合计 ${yuan(snapshot.minimumRentFen)}`},
    {label:'续付与暂停',value:'每累计使用 30 天为一个月。连续启用满 30 天可暂停，至少提前 72 小时申请，经平台同意并实际收车后暂停至少 7 天。恢复先用已付余额及原月剩余里程，再用下一月前预付。'},
   ]:[
   {label:'最低付费承诺',value:`${snapshot.minimumMonths} 个完整服务月，合计 ${yuan(snapshot.minimumRentFen)}`},
   {label:'合同有效期',value:`生效后 ${snapshot.validityMonths} 个月，每段启用至少 ${snapshot.minimumSegmentMonths} 个完整服务月`},
   {label:'首段档期（北京时间）',value:`${shanghai.format(new Date(window.startsAt))} 至 ${shanghai.format(new Date(window.endsAt))}`},
   {label:'首段月租',value:`${window.segmentMonths} 个完整服务月，合计 ${yuan(snapshot.monthlyFen*window.segmentMonths)}`},
   ]),
   {label:'保证金结算',value:'暂停期间保留，到期先冲抵未付的最低承诺租金，余额按约定结算。'},
   {label:'每服务月里程',value:`${snapshot.kilometersPerMonth} 公里，同月各车合计，月末清零`},
   {label:'普通车型超里程',value:yuan(snapshot.excessMileageFen)+'/公里，特殊车型差异单价须在用车确认前另行确认。'},
  ]},
  {title:'冻结车型及年款范围',rows:snapshot.scope.map(({label,key,years})=>({
   label,value:[...new Set(years.map(year=>year.year))].sort((left,right)=>left-right).join('、')+' 款'+(scarce.has(key)?'（稀缺，视档期开放）':''),
  }))},
  {title:'开盒与交付确认',rows:[
   {label:'首盒',value:'首期到账后免费开盒。首盒在订阅协议签约出租方可交付完整档期的车源内抽取，抽取前展示当次可用车型及年款。'},
   {label:'配车机制',value:'同车型的不同年款和实车合并为一个抽取项。当次有 N 项时每项概率为 1/N，库存变化时刷新并重新确认。'},
   {label:'确认车辆前重抽',value:'每张配车单最多成功重抽一次，扣 1 积分并排除刚抽中的车型及其全部年款。'},
   {label:'交付确认',value:'开盒后另行确认车型、年款、实车、实际出租方及交付窗口，再按相应文书办理签署和交接。'},
   ...(snapshot.ruleVersionId===blindBoxR4RuleVersion||flex?[
    {label:'正常轮换',value:'同一实车按实际交付起算，套餐价连续使用最长 720 小时。至少提前 72 小时送达轮换通知。正常轮换首抽免费，只排除当前实车。'},
    {label:'原车留用',value:'须另行确认可用期间。每 24 小时加收 999 元，按实际分钟计，原用车段及合同届满日仍按签约约定执行。'},
   ]:[]),
  ]},
 ];
}
