import {luxuryNoticeTypes} from '../luxury-maincar/application-notices';
import {r4MileageType,r4SegmentType,r4ConfirmationType} from '../luxury-maincar/r4-documents';
import {z} from 'zod';
import {simpleCooperationDocumentType} from './simple-cooperation-template';
import {blindBoxTemplateTypes} from '../luxury-blindbox/package-documents';

export const legalDocumentProductTypes=['EV_SUBSCRIPTION','LUXURY_SUBSCRIPTION','COMMON','UNCLASSIFIED'] as const;
export type LegalDocumentProductType=typeof legalDocumentProductTypes[number];
const productTypeInput=z.enum(legalDocumentProductTypes);
const labels:Record<LegalDocumentProductType,string>={EV_SUBSCRIPTION:'纯电订阅',LUXURY_SUBSCRIPTION:'豪车订阅',COMMON:'共用文书',UNCLASSIFIED:'待归类'};

// Presentation/filter metadata only. These exact type lists neither authorize a
// template for a transaction nor replace the signing source/type/hash checks.
// Never infer from title, content, a type prefix or the vehicle's powertrain.
const typesByProduct={
 LUXURY_SUBSCRIPTION:[...luxuryNoticeTypes,...blindBoxTemplateTypes,r4MileageType,r4SegmentType,r4ConfirmationType,
  'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3','luxury-scene-policy-v3','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3',
  'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2','usage-policy-luxury-maincar-monthly-v2','luxury-scene-policy-v2','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2',
  // luxury-maincar/contracts.ts and policy.ts; luxury-scenarios/scene-template.ts
  // and scheduling-policy.ts explicitly select these five dedicated types.
  'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V1','usage-policy-luxury-maincar-monthly-v1',
  'ELECTRONIC_LUXURY_MAINCAR_V1','usage-policy-luxury-maincar-quarter-v1',
  'luxury-scene-policy-v1','luxury-scene-scheduling-v1','ELECTRONIC_LUXURY_SCENE_V1','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1',
  // Historical package documents remain identifiable: luxury/contracts.ts and
  // usage/policy.ts select these separately from the main-car generation.
  'ELECTRONIC_LUXURY_SUBSCRIPTION_V1','usage-policy-luxury-quarter-v1',
 ],
 EV_SUBSCRIPTION:[
  // electronic-documents/initial-terms.ts selects V31_SUBSCRIPTION only for the
  // non-luxury path. vehicle-changes/service.ts and order-renewals/context.ts
  // exclude main-car orders from ordinary swap and renewal processing.
  'ELECTRONIC_V31_SUBSCRIPTION','ELECTRONIC_V31_VEHICLE_SWAP','ELECTRONIC_V31_RENEWAL',
  // Existing standard subscription/owner-signing and paper rental variants;
  // luxury-maincar/contracts.ts requires its dedicated electronic contract.
  'subscription','owner-rental-contract','OFFLINE_RENTAL',
  'delivery-delay-amendment','vehicle-change','vehicle-change-amendment',
  'owner-delivery-delay','owner-vehicle-change','OFFLINE_ORDER_AMENDMENT','OFFLINE_RENEWAL_CANCELLATION',
  // usage/policy.ts branches to dedicated luxury policies before these types;
  // vehicle-changes/account.ts excludes main-car swap-credit purchases.
  'usage-policy','usage-policy-v2','mileage-pack','swap-credit-v2',
 ],
 COMMON:[
  // Cooperation/authority and exit documents belong to shared workflows, not
  // all V31 documents are EV-only. In particular orders/termination.ts uses
  // V31_EARLY_TERMINATION for LUXURY_MAINCAR as well as standard subscriptions.
  simpleCooperationDocumentType,'ELECTRONIC_V31_COOPERATION','ELECTRONIC_V31_COOPERATION_GRANT',
  'ELECTRONIC_V31_PRE_DELIVERY_CANCELLATION','ELECTRONIC_V31_EARLY_TERMINATION',
  'OFFLINE_OWNER_COOPERATION','OFFLINE_TERMINATION',
  // auth/consents.ts, luxury-maincar/applications.ts and luxury/controller.ts
  // share terms/privacy. 'application' remains visible for historical consents.
  // The remaining entries serve platform consent, identity or technical flows.
  'application','privacy','terms','credit-verification',
  'technical-signing-verification','owner-identity','owner-authorization-letter',
  'owner-auto-sign','owner-data-sharing',
  // Generic receipt/handover documents describe physical delivery/return, not
  // subscription pricing: operations/online-handover.ts and offline-documents.
  'handover','handover-location','owner-handover','OFFLINE_DELIVERY_RECEIPT',
  'OFFLINE_RETURN_RECEIPT','ONLINE_HANDOVER_TERMS',
 ],
} as const;
const typeProducts=new Map<string,LegalDocumentProductType>(Object.entries(typesByProduct).flatMap(([productType,types])=>types.map(type=>[type,productType as LegalDocumentProductType] as const)));
const classifiedTypes=[...typeProducts.keys()];

export function legalDocumentProductType(type:unknown):LegalDocumentProductType{
 return typeof type==='string'?typeProducts.get(type)??'UNCLASSIFIED':'UNCLASSIFIED';
}
export function withLegalDocumentProductType<T extends {type?:unknown}>(document:T){
 const productType=legalDocumentProductType(document.type);
 return{...document,productType,productTypeLabel:labels[productType]};
}
/** Apply in the database before pagination; unknown future types stay visible. */
export function legalDocumentProductTypeFilter(raw:unknown){
 const productType=productTypeInput.parse(raw);
 return{type:productType==='UNCLASSIFIED'?{notIn:classifiedTypes}:{in:[...typesByProduct[productType]]}};
}
