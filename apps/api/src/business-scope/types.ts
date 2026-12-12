export type BusinessKind = 'STANDARD_SUBSCRIPTION' | 'LUXURY_LEGACY' | 'LUXURY_MAINCAR' | 'LUXURY_BLIND_BOX';
export interface CustomerBusinessScope {
 customerId:string;
 appId:string;
 businessKinds: readonly BusinessKind[];
}
