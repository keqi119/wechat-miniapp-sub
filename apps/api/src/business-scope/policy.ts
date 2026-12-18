import {ensure} from '../common/errors';
import {miniappRegistry} from '../integrations/miniapp-config';
import {assertMainCarSnapshot,isSegmentedMainCar} from '../luxury-maincar/policy';
import {assertPackageSnapshot} from '../luxury/policy';
import {parseBlindBoxPackageSnapshot} from '../luxury-blindbox/package-policy';
import {canonicalHash} from '../customers/types';
import type {BusinessKind, CustomerBusinessScope} from './types';
import {confirmedFirstCar,matchesFirstCarContract,needsFirstCarConfirmation,type FirstCarConfirmations} from './first-car';

export const luxuryAppId='wxc7275031f0e23983';
function kinds(appId:string):readonly BusinessKind[]{
 return appId===luxuryAppId?['LUXURY_LEGACY','LUXURY_MAINCAR']:['STANDARD_SUBSCRIPTION'];
}
export function resolveCustomerBusinessScope(request:any):CustomerBusinessScope {
 const {session,miniappAppId}=request;
 const appId=session?.appId||miniappRegistry().legacyAppId;
 const customerId=session?.customerId??session?.customer?.id;
 ensure(typeof customerId==='string' && (!session?.customer||session.customer.id===customerId) && miniappAppId===appId,403,'MINIAPP_SESSION_MISMATCH','请重新登录当前小程序');
 return {customerId,appId,businessKinds:kinds(appId)};
}
export function requireBusinessKind(scope:CustomerBusinessScope,kind:BusinessKind){
 ensure(scope.businessKinds.includes(kind),404,'NOT_FOUND','记录不存在');
}
export function classifyApplication(row:any,confirmations?:FirstCarConfirmations):BusinessKind|null {
 if(!row)return null;
 if(row.businessKind==='LUXURY_BLIND_BOX'||row.blindBoxPackageSnapshot!=null||row.blindBoxRequest){
  const request=row.blindBoxRequest,reservation=request?.reservation;
  if(row.businessKind!=='LUXURY_BLIND_BOX'||row.originAppId!==luxuryAppId||row.subscriptionPlanId!=null||
   row.mainCarSnapshot!=null||row.luxuryPackageSnapshot!=null||
   request?.applicationId!==row.id||request?.customerId!==row.customerId||request?.appId!==luxuryAppId||
   !reservation||request.reservationId!==reservation.id||reservation.customerId!==row.customerId||
   reservation.appId!==luxuryAppId||reservation.vehicleId!==row.vehicleId||reservation.poolVersionId!==request.poolVersionId||
   reservation.packageHash!==request.packageHash)return null;
  try{return parseBlindBoxPackageSnapshot(row.blindBoxPackageSnapshot).snapshotHash===request.packageHash?'LUXURY_BLIND_BOX':null;}
  catch{return null;}
 }
 const plan=row.subscriptionPlan;
 if(plan&&Object.hasOwn(plan,'scopeProductKind')&&!plan.scopeProductKind)return null;
 const productKind=plan?.scopeProductKind??plan?.productVersion?.businessKind;
 const validPlan=!!row.vehicleId&&plan?.id===row.subscriptionPlanId&&plan?.vehicleId===row.vehicleId&&(!plan.productVersionId||plan.productVersion?.id===plan.productVersionId);
 let inferred:BusinessKind|null=null;
 if(row.luxuryPackageSnapshot!=null){
  try{assertPackageSnapshot(row.luxuryPackageSnapshot);}catch{return null;}
  if(row.mainCarSnapshot!=null||plan&&(!validPlan||plan.productVersionId!==row.luxuryPackageSnapshot.productVersionId||!Array.isArray(row.luxuryPackageSnapshot.vehicleIds)||!row.luxuryPackageSnapshot.vehicleIds.includes(row.vehicleId)))return null;
  inferred='LUXURY_LEGACY';
 }else if(row.mainCarSnapshot!=null){
  // Main-car evidence must be explicitly attributed by the trusted writer.
  if(row.businessKind!=='LUXURY_MAINCAR')return null;
  try{assertMainCarSnapshot(row.mainCarSnapshot);}catch{return null;}
  if(isSegmentedMainCar(row)&&(!Number.isInteger(row.mainCarRequestedMonths)||row.mainCarRequestedMonths<1||row.mainCarRequestedMonths>row.mainCarSnapshot.months))return null;
  const snapshot=row.mainCarSnapshot;
  if(!validPlan||plan.productVersionId!==snapshot.productVersionId||!Array.isArray(snapshot.vehicleIds))return null;
  if(!snapshot.vehicleIds.includes(row.vehicleId)&&!confirmedFirstCar(row,snapshot,confirmations))return null;
  inferred='LUXURY_MAINCAR';
 }else if(row.businessKind==='LUXURY_MAINCAR'){
  return null;
 }else if(validPlan&&(!productKind||productKind==='STANDARD_SUBSCRIPTION')){
  inferred='STANDARD_SUBSCRIPTION';
 }
 if(!inferred||!['STANDARD_SUBSCRIPTION','LUXURY_LEGACY','LUXURY_MAINCAR'].includes(inferred))return null;
 if(row.businessKind!=null&&row.businessKind!==inferred || productKind!=null&&productKind!==inferred)return null;
 if(row.originAppId!=null&&!kinds(row.originAppId).includes(inferred))return null;
 if(inferred==='LUXURY_MAINCAR'&&row.originAppId!==luxuryAppId || inferred==='LUXURY_LEGACY'&&row.luxuryPackageSnapshot==null)return null;
 return inferred;
}
export function classifyOrder(row:any,confirmations?:FirstCarConfirmations):BusinessKind|null {
 const app=row.application;
 const kind=classifyApplication(app,confirmations);
 if(kind==='LUXURY_BLIND_BOX'){
  const request=app.blindBoxRequest,reservation=request.reservation,snapshot=row.finalPlanSnapshot,source=snapshot?.blindBoxReservation,quote=snapshot?.blindBoxQuote;
  return row.businessKind===kind&&row.customerId===app.customerId&&row.originAppId===luxuryAppId&&
   request.status==='CONFIRMED'&&reservation.orderId===row.id&&source?.id===reservation.id&&source.packageHash===request.packageHash&&
   source.poolVersionId===request.poolVersionId&&quote?.requestId===request.id&&quote.packageHash===request.packageHash&&
   snapshot.commercialHash===request.quoteHash&&canonicalHash(quote)===request.quoteHash?kind:null;
 }
 if(!kind||app.customerId!==row.customerId || row.businessKind!=null&&row.businessKind!==kind ||
    row.originAppId!=null&&(!kinds(row.originAppId).includes(kind)||app.originAppId!=null&&row.originAppId!==app.originAppId))return null;
 if(app.subscriptionPlan?.vehicle?.virtualAcceptanceScopeId&&app.subscriptionPlan.virtualOrderId!==row.id)return null;
 const snap=row.finalPlanSnapshot;
 if(snap?.applicationId!=null&&snap.applicationId!==app.id)return null;
 const product=snap?.productSnapshot;
 if(product?.productVersionId!=null&&product.productVersionId!==app.subscriptionPlan?.productVersionId)return null;
 if(product?.businessKind!=null&&product.businessKind!==kind)return null;
 if(kind==='LUXURY_MAINCAR'&&!snap?.mainCarSnapshot)return null;
 if(snap?.luxuryPackageSnapshot!=null){
  if(kind!=='LUXURY_LEGACY'||snap.luxuryPackageSnapshot.snapshotHash!==app.luxuryPackageSnapshot?.snapshotHash)return null;
  try{assertPackageSnapshot(snap.luxuryPackageSnapshot);}catch{return null;}
 }
 if(snap?.mainCarSnapshot!=null){
  if(kind!=='LUXURY_MAINCAR'||snap.mainCarSnapshot.snapshotHash!==app.mainCarSnapshot?.snapshotHash)return null;
  try{assertMainCarSnapshot(snap.mainCarSnapshot);}catch{return null;}
  if(isSegmentedMainCar(snap)&&snap.months!==app.mainCarRequestedMonths)return null;
  if(needsFirstCarConfirmation(app)&&!matchesFirstCarContract(row))return null;
 }
 return kind;
}
export function customerPaymentView(row:any) {
 const {id,billId,status,amount,createdAt,updatedAt,succeededAt,reconciliationRequired}=row;
 return {id,billId,status,amount,createdAt,updatedAt,succeededAt,reconciliationRequired};
}
export type CustomerPaymentDto=ReturnType<typeof customerPaymentView>;
