import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Db} from '../src/common/db';
import {PartnerFinanceWorkspaceController} from '../src/partners/settlement-controller';

export async function rentReader(db:Db,ownerId:string,reviewedBy:string){
 const portal=new PartnerFinanceWorkspaceController(db);
 const grant=await db.partnerPortalAccess.create({data:{ownerId,accessVersion:1,status:'ENABLED',displayName:'合成只读授权',
  mobileHash:randomUUID(),maskedMobile:'***',bindingMethod:'REVIEWED',reviewedBy,reviewedAt:new Date()}});
 const viewer={partnerPortalSession:await db.partnerPortalSession.create({data:{id:randomUUID(),mode:'PARTNER_READONLY',
  mobileHash:grant.mobileHash!,maskedMobile:'***',csrfToken:randomUUID(),expiresAt:new Date(Date.now()+3600000),consentSnapshot:[],
  scopeSnapshot:[{accessId:grant.id,ownerId,accessVersion:1}]}})};
 return {portal,viewer,grant};
}

export async function ownerRentLine(db:Db,reviewedBy:string,finished:any){
 const {id,ownerId,lines,status}=finished;
 const {portal,viewer,grant}=await rentReader(db,ownerId,reviewedBy);
 try{
  const read=()=>portal.settlement(viewer,ownerId,id);
  const result=await read();
  assert.equal(result.status,status);assert.equal(result.lines.length,1);
  const line=lines[0],detail:any=result.lines[0],p=line.sourceSnapshot.preview;
  assert.equal(detail.id,line.id);assert.equal(detail.payableAmount,line.payableAmount);
  assert.equal(detail.summary.plateNumber,p.agreement.plateNumber);assert.equal(detail.summary.rateBps,p.agreement.partnerRateBps);
  assert.equal(detail.summary.agreementVersion,p.agreement.version);assert.equal(detail.summary.agreementNumber,p.agreement.number);
  const encoded=JSON.stringify(result);
  for(const k of [line.orderId,p.agreement.vin,p.agreement.vehicleId,p.agreement.signedSha256,p.payments[0].paymentId,
   'orderId','assignmentId','receiptId','customerId','proofHash','sourceHash','sourceSnapshot','evidence','transactionId','00000000000000'])
   assert.ok(k&&!encoded.includes(k));
  assert.equal(detail.summary.basisFen,(p.month||p.scene||p.additional).basisFen);
  assert.deepEqual(detail.summary.periods.map(({from,to}:any)=>({from,to})),
   (p.month?.lines||(p.scene?[p.actual]:p.additional.intervals)).map(({from,to}:any)=>({from,to})));
  if(result.paymentProgress){
   const {paidFen,offsetFen=0,unpaidFen}=result.paymentProgress;
   assert.deepEqual(detail.summary.balance,{paidFen,offsetFen,unpaidFen,dueOn:finished.c04.balance.lines[0].dueOn});
  }else{
   assert.equal(detail.summary.balance,undefined);assert.deepEqual(result.recoveryProgress,finished.c04.recoveryProgress);
  }
  await db.partnerPortalAccess.update({where:{id:grant.id},data:{accessVersion:{increment:1}}});
  await assert.rejects(read(),(e:any)=>e?.getResponse?.().error?.code==='PARTNER_ACCESS_DENIED');
  return detail.summary;
 }finally{
  await db.partnerPortalSession.delete({where:{id:viewer.partnerPortalSession.id}});
  await db.partnerPortalAccess.delete({where:{id:grant.id}});
 }
}
