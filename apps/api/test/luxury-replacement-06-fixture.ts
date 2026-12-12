import assert from 'node:assert/strict';
import {command} from './seven-module-journey-fixtures';
import {v31FixtureContent} from './v31-cooperation-fixture';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {ElectronicDocumentService} from '../src/electronic-documents/service';
import {verifiedOriginalFailure} from '../src/electronic-documents/provider';
import {recordFadadaQuery} from '../src/esign/fadada-query-binding';
import {requireReplacementTerminationResolved} from '../src/luxury-scenarios/replacement-termination-signing';
import {expectRejectedMutation} from './luxury-scenario-receipt-siblings';

export async function prepareReplacement06(h:any,customer:any,order:any){
 const db=h.db,ord='/admin/orders/'+order.id,type='ELECTRONIC_V31_EARLY_TERMINATION',version=await db.legalDocument.aggregate({where:{type},_max:{version:true}});
 await db.legalDocument.create({data:{type,version:(version._max.version??0)+1,title:'合成终止协议',content:v31FixtureContent('06'),status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date()}});
 const proof=await h.proof(h.maker),source=await h.get(ord+'/termination');
 const offer=await h.post(ord+'/termination',{...command(source.orderRevision),sourceHash:source.sourceHash,reasonKind:'PERSONAL',reason:'核对服务终止意向',plannedReturnAt:new Date().toISOString(),returnPlace:'原交付点',evidenceFileIds:[proof.id]});
 const approved=await h.post('/admin/terminations/'+offer.id+'/review',{...command(offer.revision),decision:'VERIFIED',note:'核实原方案完整来源'},h.reviewer);
 const confirmed=await h.post('/customer/terminations/'+offer.id+'/confirm',{...command(approved.revision),proposalHash:offer.proposalHash,accepted:true},customer);
 const writer=new ContractPdfArtifactWriterService(db),prepared=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'EARLY_TERMINATION',resourceId:offer.id,...command(confirmed.revision)},h.reviewer.id,writer,{fontPath:process.env.CONTRACT_CJK_FONT_PATH}));
 const task=()=>db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}}),t=await task();
 await requireReplacementTerminationResolved(db,await db.orderTermination.findUniqueOrThrow({where:{id:offer.id}}));
 let result='9999';
 const channelCalls:string[]=[];
 const provider:any={upload:async()=>{channelCalls.push('UPLOAD');return {evidenceHash:'a'.repeat(64)};},manualUrl:async()=>{channelCalls.push('SIGN');return {url:'https://synthetic.invalid/'};},querySigner:async(doc:any,p:any)=>{
  channelCalls.push('QUERY');
  const raw={code:1,data:{result}},expected={contractId:doc.providerContractId,customerId:p.providerCustomerId,transactionId:p.transactionId};
  recordFadadaQuery(raw,expected);
  if(result==='9999')return {status:'UNKNOWN',evidenceHash:'b'.repeat(64)};
  const answer=verifiedOriginalFailure({raw,status:'FAILED',resultCode:result},expected);assert.ok(answer);return answer;
 }};
 const service=new ElectronicDocumentService(db,provider,writer),admin={kind:'ADMIN' as const,id:h.reviewer.id};
 await service.start(admin,t.id,command(t.revision));
 const sign=async()=>service.sign({kind:'CUSTOMER',id:customer.id},t.id,{...command((await task()).revision),accepted:true,sourceSha256:t.sourceSha256});
 return {taskId:t.id,sign,channelCalls,withdraw:async()=>{await service.withdraw(admin,t.id,{...command((await task()).revision),reason:'停止新派发并核实原交易'});assert.equal((await task()).stopStatus,'NEEDS_REVIEW');},resolve:async()=>{
  result='3003';await service.reconcileStopped(t.id);await service.reconcileStopped(t.id);
  const where={action:'EARLY_TERMINATION_SIGNER_FAILED',resourceType:'electronic-documents',resourceId:t.id};
  assert.equal(await db.auditLog.count({where}),1);
  const row=await db.auditLog.findFirstOrThrow({where}),s=row.data.source;
  assert.equal(s.contractId,t.contractId);assert.equal(s.taskId,t.id);assert.equal(s.failureCode,'3003');
  assert.equal((await task()).stopStatus,'NEEDS_REVIEW');
  await expectRejectedMutation(db,tx=>tx.auditLog.create({data:{...where,actorType:'SYSTEM',actorId:'SYSTEM',data:{...row.data,source:{...s,transactionId:'different-original'}}}}),/invalid early termination signer failure evidence/i);
  await expectRejectedMutation(db,tx=>tx.auditLog.update({where:{id:row.id},data:{actorId:'altered'}}),/immutable/i);
  await expectRejectedMutation(db,tx=>tx.auditLog.delete({where:{id:row.id}}),/immutable/i);
  await expectRejectedMutation(db,tx=>tx.auditLog.create({data:{...where,actorType:'SYSTEM',actorId:'SYSTEM',data:row.data}}),/unique constraint|duplicate key/i);
 }};
}
