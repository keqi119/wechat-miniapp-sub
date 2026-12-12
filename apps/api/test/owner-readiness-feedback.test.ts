import './legacy-esign-mode';
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {OwnerH5Service} from '../src/owner-h5/service';
import {ownerMobileHash} from '../src/owner-h5/legal-representative';
import {OwnerService} from '../src/owner-signing/owner.service';
import {buildLessorSnapshot} from '../src/owner-signing/lessor';
import {OwnerIdentityService} from '../src/owner-signing/identity';
import {encryptIdentity} from '../src/esign/fadada/fadada-safety';
import {createHash} from 'node:crypto';
import {portalPathPolicy} from '../src/owner-h5/access';
import {electronicOwnerRoute} from '../src/owner-h5/electronic-access';

const envKeys=['SESSION_SECRET','OWNER_ONBOARDING_ENABLED','OWNER_CONTRACTS_ENABLED','OWNER_AUTHORIZATION_ENABLED','OWNER_AUTHORIZATION_SCOPE_VERSION'] as const;
const previous=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
before(()=>{process.env.SESSION_SECRET='synthetic-readiness-test-secret-32-characters';process.env.OWNER_ONBOARDING_ENABLED='true';process.env.OWNER_CONTRACTS_ENABLED='true';process.env.OWNER_AUTHORIZATION_ENABLED='true';process.env.OWNER_AUTHORIZATION_SCOPE_VERSION='2';});
after(()=>{for(const key of envKeys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}});

function fixture(){
 const now=new Date(),customer={id:'customer',mobile:'19900000001'};
 const profile={name:'测试法人',mobileHash:ownerMobileHash(customer.mobile),maskedMobile:'199****0001',revision:1};
 const account:any={realNameStatus:'VERIFIED',certStatus:'BOUND',certSerialNo:'private-certificate',providerCustomerId:'private-provider',managerCustomerId:customer.id,verificationTransactionNo:'private-verification',checkedAt:now,consentedAt:now,leaseToken:null,leaseUntil:null,consentSnapshot:{channel:'OWNER_LEGAL_H5',customerId:customer.id,legalRevision:1,legalName:profile.name,legalMobileHash:profile.mobileHash}};
 const seal:any={id:'seal',status:'ACTIVE',checkedAt:now,imageHash:'a'.repeat(64),providerCustomerId:account.providerCustomerId};
 const owner:any={id:'owner',name:'合成企业',creditCode:'913100000000000001',address:'合成地址',contactPhone:'19900000002',status:'VERIFIED',revision:1,esignAccount:account,legalRepresentative:profile,seals:[seal],authorities:[]};
 const member:any={id:'member',customerId:customer.id,ownerId:owner.id,status:'VERIFIED',verifiedSerialNo:account.verificationTransactionNo,customer,owner};
 const binding:any={id:'binding',status:'APPROVED',reviewedBy:'operator',reviewedAt:now,revision:1,evidenceFileId:'file',owner};
 const db:any={customer:{findUnique:async()=>customer},ownerMember:{findUnique:async()=>member,findMany:async()=>[member]},ownerVehicle:{findMany:async()=>[{vehicleId:'vehicle'}],findUnique:async()=>({...binding,owner:{...owner,seals:owner.seals.filter((s:any)=>s.status==='ACTIVE')}})},storedFile:{findUnique:async()=>({sha256:'b'.repeat(64)})},legalDocument:{findFirst:async({where}:any)=>({id:where.type,type:where.type,version:3,title:'合成文案',content:where.type==='owner-data-sharing'?'向{{lessorName}}提供本单信息':'合成正文',confirmedBy:'operator',confirmedAt:now})}};
 db.virtualAcceptanceScope={findFirst:async()=>null};
 db.ownerESignAccount={findUnique:async()=>null};
 for(const model of ['vehicleDocumentFile','assetPrivateFile','vehicleInspectionFile','electronicFileQuarantine'])db[model]={count:async()=>0};db.storedFile.count=async()=>0;
 db.ownerSeal={findMany:async()=>owner.seals};
 const service=new OwnerH5Service(db,new OwnerService(db),{} as any,{} as any,{enabled:true,accountRegisterEnabled:true,realNameVerifyEnabled:true} as any);
 return{account,seal,owner,member,binding,service,db,detail:()=>service.detail(customer.id,owner.id) as Promise<any>,list:()=>service.list(customer.id) as Promise<any[]>};
}

function signingFixture(){
 const f=fixture(),{owner,member,account,seal,db}=f,at=new Date();
 owner.subjectType='ENTERPRISE';owner.legalRepresentative.evidenceHash='a'.repeat(64);member.verifiedAt=at;
 Object.assign(account,{verifiedAt:at,evidenceHash:'b'.repeat(64),certSubjectHash:'c'.repeat(64),certEvidenceHash:'d'.repeat(64),certValidFrom:new Date(at.getTime()-3600000),certValidUntil:new Date(at.getTime()+3600000),certCheckedAt:at});
 account.consentSnapshot.ownerId=owner.id;
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
 const config:any={enabled:true,accountRegisterEnabled:true,realNameVerifyEnabled:true,identityEncryptionKey:Buffer.alloc(32,9).toString('base64')};
 const image={imageBase64:png,imageType:'image/png'};
 Object.assign(seal,{ownerId:owner.id,providerSignatureId:'private-signature',selectedBy:member.customerId,selectedAt:at,imageHash:createHash('sha256').update(Buffer.from(png,'base64')).digest('hex')});
 const encrypt=(value:unknown)=>encryptIdentity(value,`owner:${owner.id}:seal:${seal.providerSignatureId}`,config.identityEncryptionKey);
 seal.imageCiphertext=encrypt({...image,providerCustomerId:'private-field'});
 db.ownerMember.findUnique=async({where}:any)=>where.ownerId_customerId.ownerId===owner.id&&where.ownerId_customerId.customerId===member.customerId?member:null;
 db.ownerAutoAuthority={findMany:async()=>[]};db.serial=async(fn:any)=>fn(db);
 const owners=new OwnerService(db),identity=new OwnerIdentityService(db,owners,config,{} as any);
 const service=new OwnerH5Service(db,owners,identity,{} as any,config);
 return{...f,at,image,encrypt,service,detail:()=>service.detail(member.customerId,owner.id) as Promise<any>};
}

test('legal identity detail projects exact local signing factors, checked time and the current seal link',async()=>{
 const f=signingFixture(),ready=(await f.detail()).signingReadiness;
 assert.equal(ready.state,'READY');assert.equal(ready.role,'OWNER');
 assert.deepEqual(ready.items.map(({key,state}:any)=>[key,state]),[['identity','READY'],['certificate','READY'],['seal','READY'],['authorization','NOT_REQUIRED']]);
 assert.deepEqual(ready.blockers,[]);assert.ok(Date.parse(ready.checkedAt)>=f.at.getTime());
 assert.equal(ready.evidenceCheckedAt,f.account.checkedAt.toISOString());
 assert.deepEqual(ready.activeSeal,{imagePath:`/owners/${f.owner.id}/active-seal/image`,checkedAt:f.seal.checkedAt.toISOString()});
 assert.deepEqual(ready.platform,{state:'BLOCKED',message:'平台签署条件待平台处理。'});
 assert.doesNotMatch(JSON.stringify(ready),/private-|consentSnapshot|certSerialNo|imageHash|imageCiphertext/);
 f.account.certValidUntil=new Date(0);
 const expired=(await f.detail()).signingReadiness;
 assert.equal(expired.state,'BLOCKED');assert.equal(expired.items.find((item:any)=>item.key==='certificate').state,'BLOCKED');
 assert.ok(expired.blockers.some((item:any)=>item.code==='ELECTRONIC_CERTIFICATE_REQUIRED'));
 assert.equal(expired.items.find((item:any)=>item.key==='seal').state,'READY');
 f.account.managerCustomerId='former-legal';
 const former=(await f.detail()).signingReadiness;
 assert.equal(former.evidenceCheckedAt,null);assert.equal(former.activeSeal,null);
});

test('legal identity uses the platform authorization gate only for the platform own registered entity',async()=>{
 const f=signingFixture();f.owner.name='上海宁达信息科技有限公司';
 const env={FADADA_PLATFORM_CUSTOMER_ID:f.account.providerCustomerId,FADADA_PLATFORM_SIGNATURE_ID:f.seal.providerSignatureId,OWNER_AUTHORIZATION_SCOPE_VERSION:'3',OWNER_AUTO_SIGNING_ENABLED:'true'};
 const before=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));Object.assign(process.env,env);
 try{
  const view=(await f.detail()).signingReadiness;
  assert.equal(view.role,'PLATFORM');assert.deepEqual(view.items.map(({key,state}:any)=>[key,state]),[['identity','READY'],['certificate','READY'],['seal','READY'],['authorization','BLOCKED']]);
  assert.equal('platform' in view,false);
  assert.ok(view.blockers.some((item:any)=>item.code==='ELECTRONIC_AUTO_AUTHORITY_REQUIRED'));
 }finally{for(const [key,value] of Object.entries(before)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test('the legal active-seal read withholds stale, switched, revoked, foreign or tampered images',async()=>{
 const f=signingFixture(),read=(customerId=f.member.customerId,ownerId=f.owner.id)=>f.service.activeSealImage(customerId,ownerId);
 const code=(code:string)=>(error:any)=>error.getResponse?.().error?.code===code;
 assert.deepEqual(await read(),f.image);
 await assert.rejects(read(f.member.customerId,'another-company'),code('OWNER_LEGAL_REQUIRED'));
 await assert.rejects(read('another-person'),code('OWNER_LEGAL_REQUIRED'));
 for(const changes of [{status:'DISCOVERED'},{checkedAt:new Date(0)},{providerCustomerId:'other-provider'},{selectedBy:'previous-legal'},{imageHash:'f'.repeat(64)},{imageCiphertext:f.encrypt({...f.image,imageType:'image/jpeg'})},{imageCiphertext:f.encrypt({...f.image,imageType:'image/svg+xml'})}]){
  const original={...f.seal};Object.assign(f.seal,changes);
  await assert.rejects(read(),code('OWNER_SEAL_IMAGE_UNAVAILABLE'));
  Object.assign(f.seal,original);
 }
 f.owner.seals.push({...f.seal,id:'ambiguous-active'});
 await assert.rejects(read(),code('OWNER_SEAL_IMAGE_UNAVAILABLE'));f.owner.seals.pop();
 f.member.status='SUSPENDED';await assert.rejects(read(),code('OWNER_LEGAL_REQUIRED'));
 const path='/owner-h5/owners/owner/active-seal/image';
 assert.equal(electronicOwnerRoute('GET',path),true);assert.equal(electronicOwnerRoute('POST',path),false);
 assert.equal(portalPathPolicy('GET',path),'UNKNOWN');
});

test('stale historical certification and selected seal say refresh required in both list and detail',async()=>{
 const f=fixture();f.account.checkedAt=f.seal.checkedAt=new Date(Date.now()-86400001);
 const detail=await f.detail(),list=await f.list();
 assert.equal(detail.verificationDisplay?.state,'REFRESH_REQUIRED');
 assert.equal(detail.verificationDisplay.label,'待更新核验');
 assert.equal(detail.verificationDisplay.certification.state,'REFRESH_REQUIRED');
 assert.equal(detail.verificationDisplay.seal.state,'REFRESH_REQUIRED');
 assert.match(detail.verificationDisplay.seal.label,/已选/);
 assert.deepEqual(list[0].verificationDisplay,detail.verificationDisplay);
 assert.equal(detail.certificationComplete,false);assert.equal(detail.capabilities.canRefreshVerification,true);assert.equal(detail.capabilities.canSelectSeal,false);
 assert.equal(detail.realNameStatus,'VERIFIED');assert.equal(detail.certStatus,'BOUND');assert.equal(detail.seals[0].status,'ACTIVE');
 assert.doesNotMatch(detail.blockers.join('；'),/已过期|选择本企业印章/);
 assert.doesNotMatch(JSON.stringify(detail.verificationDisplay),/private-|legalMobileHash/);
});

test('incomplete real-name evidence never displays historic certification as ready',async()=>{
 const f=fixture();f.owner.status='DRAFT';f.member.status='CLAIMED';f.account.realNameStatus='PENDING';
 const detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'INCOMPLETE');assert.equal(detail.verificationDisplay.certification.state,'INCOMPLETE');assert.equal(detail.certificationComplete,false);
 assert.match(detail.verificationDisplay.certification.message,/法人|认证/);
});

test('unknown certificate is distinguished from a stale bound certificate',async()=>{
 const f=fixture();f.account.certStatus='UNKNOWN';f.account.certSerialNo=null;
 const detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'INCOMPLETE');assert.equal(detail.verificationDisplay.certification.state,'INCOMPLETE');assert.match(detail.verificationDisplay.certification.message,/尚未确认有效/);assert.doesNotMatch(detail.verificationDisplay.certification.message,/已过期/);assert.equal(detail.certificationComplete,false);
});

test('fresh certification with no selected seal asks for selection',async()=>{
 const f=fixture();f.seal.status='DISCOVERED';
 const detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'INCOMPLETE');assert.equal(detail.verificationDisplay.certification.state,'VERIFIED');assert.equal(detail.verificationDisplay.seal.state,'NOT_SELECTED');assert.match(detail.verificationDisplay.seal.message,/选用/);assert.equal(detail.certificationComplete,true);assert.equal(detail.capabilities.canSelectSeal,true);
});

test('selected seal with stale evidence stays selected but requires refresh',async()=>{
 const f=fixture();f.seal.checkedAt=new Date(Date.now()-86400001);
 const detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'REFRESH_REQUIRED');assert.equal(detail.verificationDisplay.certification.state,'VERIFIED');assert.equal(detail.verificationDisplay.seal.state,'REFRESH_REQUIRED');assert.match(detail.verificationDisplay.seal.label,/已选/);assert.doesNotMatch(detail.blockers.join('；'),/选择本企业印章/);assert.equal(detail.readyForSigning,false);
});

test('fresh matching evidence displays ready without exposing supplier identifiers',async()=>{
 const f=fixture(),detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'READY');assert.equal(detail.verificationDisplay.certification.state,'VERIFIED');assert.equal(detail.verificationDisplay.seal.state,'READY');assert.equal(detail.certificationComplete,true);assert.equal(detail.readyForSigning,true);assert.doesNotMatch(JSON.stringify((await f.list())[0]),/private-|consentSnapshot/);
});

test('selected seal with mismatched enterprise binding is never displayed ready or exposed',async()=>{
 const f=fixture();f.seal.providerCustomerId='private-other-enterprise';
 const detail=await f.detail(),list=await f.list();
 assert.equal(detail.verificationDisplay?.state,'INCOMPLETE');assert.equal(detail.verificationDisplay.seal.state,'UNAVAILABLE');assert.equal(detail.verificationDisplay.seal.label,'印章归属待核对');assert.match(detail.verificationDisplay.seal.message,/归属.*不匹配/);
 assert.deepEqual(list[0].verificationDisplay,detail.verificationDisplay);assert.doesNotMatch(JSON.stringify(detail.verificationDisplay),/private-|providerCustomerId/);assert.doesNotMatch(JSON.stringify(list[0]),/private-|providerCustomerId/);
});

test('future account time and in-flight query retain existing H5 capability gates',async()=>{
 const f=fixture();f.account.checkedAt=new Date(Date.now()+60000);
 let detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'REFRESH_REQUIRED');assert.equal(detail.certificationComplete,false);assert.equal(detail.capabilities.canSelectSeal,false);
 f.account.checkedAt=new Date();f.account.leaseToken='lease';f.account.leaseUntil=new Date(Date.now()+60000);
 detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'PROCESSING');assert.equal(detail.capabilities.canRefreshVerification,false);assert.equal(detail.capabilities.canSelectSeal,false);
});

test('current legal consent mismatch stays incomplete and cannot offer refresh',async()=>{
 const f=fixture();f.account.consentSnapshot.legalRevision=0;
 const detail=await f.detail();assert.equal(detail.verificationDisplay?.state,'INCOMPLETE');assert.equal(detail.certificationComplete,false);assert.equal(detail.capabilities.canRefreshVerification,false);
});

test('displayed seal defects and unfinished queries cannot advertise signing capabilities',async()=>{
 for(const defect of ['different-provider','multiple-seals','future-seal','unfinished-query']){
  const f=fixture();
  if(defect==='different-provider')f.seal.providerCustomerId='unrelated-private-provider';
  if(defect==='multiple-seals')f.owner.seals.push({...f.seal,id:'seal-two'});
  if(defect==='future-seal')f.seal.checkedAt=new Date(Date.now()+60000);
  if(defect==='unfinished-query'){f.account.leaseToken='unfinished';f.account.leaseUntil=new Date(0);}
  const detail=await f.detail();
  assert.notEqual(detail.verificationDisplay.state,'READY',defect);
  assert.equal(detail.readyForSigning,false,defect);
  assert.equal(detail.capabilities.canRequestAuthority,false,defect);
  assert.equal(detail.capabilities.canEnableAuthority,false,defect);
  assert.ok(detail.blockers.length>0,defect);
 }
});

async function lessorError(f:ReturnType<typeof fixture>){
 try{await buildLessorSnapshot(f.db,'vehicle');assert.fail('expected lessor rejection');}catch(error:any){assert.equal(error.getResponse?.().error?.code,'OWNER_NOT_READY');return error.getResponse().error.message as string;}
}
test('final quote reports stale verification without claiming certificate expiry',async()=>{
 const f=fixture();f.account.checkedAt=new Date(Date.now()-86400001);const message=await lessorError(f);assert.match(message,/24小时|更新核验/);assert.match(message,/法人本人/);assert.doesNotMatch(message,/证书.*已过期|记录.*变化/);
});
test('final quote identifies actual missing enterprise, certificate and seal evidence',async()=>{
 const unverified=fixture();unverified.owner.status='DRAFT';assert.match(await lessorError(unverified),/企业.*实名|企业.*认证/);
 const cert=fixture();cert.account.certStatus='UNKNOWN';assert.match(await lessorError(cert),/尚未确认有效.*证书/);
 const seal=fixture();seal.seal.status='DISCOVERED';assert.match(await lessorError(seal),/尚未选用/);
 const mismatch=fixture();mismatch.seal.providerCustomerId='different-provider';assert.match(await lessorError(mismatch),/归属|匹配/);
});
test('lessor diagnostics retain the original lease and freshness gates without adopting display-only checks',async()=>{
 const f=fixture();f.account.leaseToken='expired-lease';f.account.leaseUntil=new Date(0);assert.match(await lessorError(f),/处理|核验任务/);
 f.account.leaseToken=null;f.account.checkedAt=new Date(Date.now()+60000);f.seal.checkedAt=new Date(0);
 const snapshot=await buildLessorSnapshot(f.db,'vehicle');assert.equal(snapshot.ownerId,f.owner.id);
 f.binding.status='DRAFT';await assert.rejects(buildLessorSnapshot(f.db,'vehicle'),(error:any)=>error.getResponse?.().error?.code==='OWNER_VEHICLE_REQUIRED');
});

test('completed current identity remains complete and cannot start again regardless of certificate freshness',async()=>{
 for(const state of ['fresh','stale','UNKNOWN','EXPIRED']){
  const f=fixture();if(state==='stale')f.account.checkedAt=new Date(0);if(['UNKNOWN','EXPIRED'].includes(state))f.account.certStatus=state;
  const d=await f.detail();assert.equal(d.verificationDisplay.identity?.complete,true,state);assert.equal(d.capabilities.canStartVerification,false,state);
 }
 const changed=fixture();changed.account.consentSnapshot.legalRevision=0;assert.equal((await changed.detail()).verificationDisplay.identity?.complete,false);
});

test('historical verification is not a current pending attempt after representative or actor changes',async()=>{
 for(const change of ['revision','actor','manager']){
  const f=fixture();if(change==='revision')f.account.consentSnapshot.legalRevision=0;if(change==='actor')f.account.consentSnapshot.customerId='previous-actor';if(change==='manager')f.account.managerCustomerId='previous-manager';
  const d=await f.detail();assert.equal(d.verificationDisplay.identity.complete,false,change);assert.equal(d.verificationDisplay.identity.currentAttempt,false,change);assert.equal(d.verificationDisplay.identity.state,'REAUTH_REQUIRED',change);assert.equal(d.capabilities.canStartVerification,true,change);
 }
});
test('only current pending proof can offer continuation and unknown or leased proof stays blocked',async()=>{
 const f=fixture();f.owner.status='DRAFT';f.member.status='CLAIMED';f.account.realNameStatus='PENDING';
 let d=await f.detail();assert.equal(d.verificationDisplay.identity.currentAttempt,true);assert.equal(d.verificationDisplay.identity.state,'PENDING');assert.equal(d.capabilities.canStartVerification,true);
 f.account.leaseToken='synthetic-lease';f.account.leaseUntil=new Date(Date.now()+60000);d=await f.detail();assert.equal(d.verificationDisplay.identity.state,'PROCESSING');assert.equal(d.capabilities.canStartVerification,false);
 f.account.leaseToken=null;f.account.leaseUntil=null;f.account.verificationTransactionNo=null;f.account.realNameStatus='VERIFY_UNKNOWN';d=await f.detail();assert.equal(d.verificationDisplay.identity.currentAttempt,false);assert.equal(d.capabilities.canStartVerification,false);
});
