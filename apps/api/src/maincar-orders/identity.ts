import {requireCurrentConsents} from '../auth/consents';
import type {CustomerESignOnboardingService} from '../esign/customer-esign-onboarding.service';
import {ensure} from '../common/errors';

export type Accounts=Pick<CustomerESignOnboardingService,'refresh'>;
export class StaleCustomerEvidence extends Error{
 constructor(readonly customerId:string,readonly identityOnly:boolean){super('MAINCAR_CHECK_IDENTITY');}
}

// Only ask the provider to re-read an already verified identity. Never initiate
// registration, certification or a new identity check. Do not date it locally.
export async function staleEvidence(tx:any,customerId:string,forSignature:boolean){
 const account=await tx.eSignAccount.findUnique({where:{customerId},
  select:{verifiedAt:true,realNameStatus:true,checkedAt:true,certCheckedAt:true,verificationLeaseToken:true}});
 if(account?.realNameStatus!=='VERIFIED'||!account.verifiedAt||account.verificationLeaseToken)return;
 const cutoff=Date.now()-86400000;
 const certificate=forSignature&&(!account.certCheckedAt||+account.certCheckedAt<=cutoff);
 if(!certificate&&account.checkedAt&&+account.checkedAt>cutoff)return;
 return new StaleCustomerEvidence(customerId,!certificate);
}

// Deliberately roll back the preflight. No provider I/O under the vehicle or
// order lock. Replay *all* guards, not just identity, after the query.
export async function withCurrentEvidence<T>(accounts:Accounts,attempt:(retry:boolean)=>Promise<T>){
 try{return await attempt(false);}
 catch(e){
  if(!(e instanceof StaleCustomerEvidence))throw e;
  try{await accounts.refresh(e.customerId,e.identityOnly);}
  catch{ensure(false,409,'MAINCAR_IDENTITY_REFRESH_PENDING','实名或签署证书核验暂未返回，请稍后重试。原订单已保留');}
  return attempt(true);
 }
}

export async function refreshPaidCustomer(db:any,accounts:Accounts,job:any){
 const stale=await db.serial(async(tx:any)=>{
  const checkout=await tx.mainCarCheckout.findFirst({where:{id:job.checkoutId,orderId:job.checkoutId,phase:'APPROVED'}});
  if(!checkout)return;
  const order=await tx.order.findFirst({where:{id:checkout.id,customerId:checkout.customerId,businessKind:'LUXURY_MAINCAR',
   status:'AWAITING_PAYMENT',contractMode:'ELECTRONIC'}});
  if(!order)return;
  if(order.serviceAnchor&&(!checkout.handoverAt||!checkout.activatedAt||!await tx.luxuryServiceSegment.findFirst({
   where:{orderId:order.id,customerId:order.customerId,vehicleId:order.vehicleId,status:'CONFIRMED',deliveryHandoverId:null},
   select:{id:true}
  })))return;
  const check=await staleEvidence(tx,checkout.customerId,false);
  if(!check)return;
  const {readDeliveryFunding}=await import('../orders/readiness');
  if(!(await readDeliveryFunding(tx,order)).ready)return;
  await requireCurrentConsents(tx,checkout.customerId,['terms','privacy']);
  return check;
 });
 if(stale)await accounts.refresh(stale.customerId,true);
}
