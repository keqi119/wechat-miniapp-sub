import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
export const LUXURY_PRICE=2999900, LUXURY_DEPOSIT=6000000, LUXURY_MONTHS=3;
export const PREFERENCE_NOTICE='车型偏好仅供运营安排参考，不承诺指定车型；首台实际车辆须由运营确认并经客户核对最终方案。';
export const LUXURY_BILLING_BLOCKER={code:'LUXURY_QUARTERLY_BILLING_NOT_READY',message:'季度里程结算及签约流程尚未开放；可提交申请并确认首车安排，暂不能确认建单或付款。'};
const id=z.string().min(1).max(200).refine(v=>v===v.trim()&&!v.includes('\0'));
const key=z.string().min(8).max(128).refine(v=>!v.includes('\0'));
const revision=z.number().int().min(0).max(2147483647);
const ids=z.array(id).min(1).max(100).refine(v=>new Set(v).size===v.length);
export const packageInput=z.object({title:z.string().trim().min(1).max(100),description:z.string().trim().min(1).max(2000),productVersionId:id,vehicleIds:ids,revision:z.literal(0),idempotencyKey:key}).strict();
export const commandInput=z.object({revision,idempotencyKey:key}).strict();
export const submitInput=z.object({packageVersionId:id,preferredVehicleIds:z.array(id).max(5).refine(v=>new Set(v).size===v.length).default([]),preferencesNonbindingAccepted:z.literal(true),consents:z.array(z.object({documentId:id,version:z.number().int().positive()}).strict()).min(1).max(10),idempotencyKey:key}).strict();
export const cancelInput=commandInput.extend({reason:z.string().trim().min(1).max(1000)}).strict();
export const reviewInput=commandInput.extend({decision:z.enum(['IN_REVIEW','REJECTED']),note:z.string().trim().min(1).max(1000)}).strict();
export const confirmVehicleInput=commandInput.extend({vehicleId:id,vehicleRevision:revision,subscriptionPlanId:id}).strict();
export const listInput=z.object({page:z.coerce.number().int().min(1).max(1000000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20),status:z.enum(['DRAFT','PUBLISHED','SUBMITTED','IN_REVIEW','REJECTED','CANCELLED','FIRST_VEHICLE_CONFIRMED']).optional()}).strict();
export function buildPackageSnapshot(row:any,product:any){
 ensure(product.productVersionId===row.productVersionId&&product.monthlyFeeAmount===LUXURY_PRICE&&product.months===LUXURY_MONTHS&&product.minimumTermMonths===LUXURY_MONTHS,409,'LUXURY_PRODUCT_PRICE','请选择月费29999元、期限及最短期限3个月的已发布产品');
 const data={schema:'LUXURY_PACKAGE_V1',packageId:row.packageId,packageVersionId:row.id,version:row.version,title:row.title,description:row.description,productVersionId:row.productVersionId,productHash:canonicalHash(product),vehicleIds:[...row.vehicleIds],monthlyFeeAmount:LUXURY_PRICE,months:LUXURY_MONTHS,depositKind:'FIXED',depositAmount:LUXURY_DEPOSIT,mileagePolicy:{policyVersion:'LUXURY_QUARTER_V1',quarterAllowanceKm:4500,quarterMonths:3,carryOver:false,billingReady:false},preferenceNotice:PREFERENCE_NOTICE};
 return {...data,snapshotHash:canonicalHash(data)};
}
export function assertPackageSnapshot(snapshot:any){
 ensure(snapshot&&typeof snapshot==='object'&&!Array.isArray(snapshot),409,'LUXURY_SNAPSHOT_INVALID','套餐冻结规则缺失');
 const {snapshotHash,...data}=snapshot;
 ensure(snapshot.schema==='LUXURY_PACKAGE_V1'&&snapshotHash===canonicalHash(data)&&snapshot.monthlyFeeAmount===LUXURY_PRICE&&snapshot.months===LUXURY_MONTHS&&snapshot.depositKind==='FIXED'&&snapshot.depositAmount===LUXURY_DEPOSIT&&snapshot.mileagePolicy?.policyVersion==='LUXURY_QUARTER_V1'&&snapshot.mileagePolicy.quarterAllowanceKm===4500&&snapshot.mileagePolicy.quarterMonths===3&&snapshot.mileagePolicy.carryOver===false&&snapshot.mileagePolicy.billingReady===false,409,'LUXURY_SNAPSHOT_INVALID','套餐冻结规则已变化');
 return snapshot;
}
export function assertLuxuryPricing(snapshot:any,input:any){
 if(!snapshot)return;
 assertPackageSnapshot(snapshot);
 ensure(input.monthlyFeeAmount===LUXURY_PRICE&&input.months===LUXURY_MONTHS&&(input.depositAmount===undefined||input.depositAmount===LUXURY_DEPOSIT)&&(!input.pricingMode||input.pricingMode==='STANDARD')&&input.acceptancePricing==null,409,'LUXURY_FIXED_PRICE','豪华订阅固定月费29999元、期限3个月、押金60000元，不允许改价或使用验收报价');
}
export function assertLuxuryOrderReady(application:any){if(application.luxuryPackageSnapshot){assertPackageSnapshot(application.luxuryPackageSnapshot);ensure(false,409,LUXURY_BILLING_BLOCKER.code,LUXURY_BILLING_BLOCKER.message);}}
export function safePackageSnapshot(s:any){assertPackageSnapshot(s);return{packageId:s.packageId,packageVersionId:s.packageVersionId,version:s.version,title:s.title,description:s.description,monthlyFeeAmount:s.monthlyFeeAmount,months:s.months,depositKind:s.depositKind,depositAmount:s.depositAmount,mileagePolicy:s.mileagePolicy,preferenceNotice:s.preferenceNotice,snapshotHash:s.snapshotHash};}
export function packagePublicView(row:any){const s=safePackageSnapshot(row.snapshot);return{id:row.id,revision:row.revision,status:row.status,...s,vehicles:(row.vehicles||[]).slice(0,5).map((v:any)=>({id:v.id,title:v.title,brand:v.brand,model:v.model,coverFileId:v.coverFileId})),canApply:row.status==='PUBLISHED',orderReadiness:{ready:false,blockers:[LUXURY_BILLING_BLOCKER]}};}

export function assertLuxuryProduct(snapshot:any,product:any){
 if(!snapshot)return;assertPackageSnapshot(snapshot);ensure(product,409,'LUXURY_PRODUCT_CHANGED','套餐须使用已发布产品来源');
 const {listingId,listingRevision,sourceHash,...base}=product;
 ensure(base.productVersionId===snapshot.productVersionId&&canonicalHash(base)===snapshot.productHash,409,'LUXURY_PRODUCT_CHANGED','套餐产品版本来源已变化');
}
