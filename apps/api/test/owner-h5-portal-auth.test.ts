import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomInt,randomUUID} from 'node:crypto';
import {tokenHash} from '../src/auth/auth.service';
import {ownerH5Config} from '../src/owner-h5/config';
import {OwnerH5AuthController} from '../src/owner-h5/auth.controller';
import {electronicOwnerRoute} from '../src/owner-h5/electronic-access';
import {ownerMobileHash} from '../src/owner-h5/legal-representative';
import {JourneyHarness,command} from './seven-module-journey-fixtures';
test('portal config is independent readonly and anonymous legal never requests signing consents',async()=>{
 assert.equal(ownerH5Config().mode,'PARTNER_READONLY');
 const requested:string[]=[];const db:any={legalDocument:{findFirst:async({where}:any)=>{requested.push(where.type);return{id:where.type,type:where.type,version:1,title:'Synthetic',content:'Synthetic'};}}};
 const controller=new OwnerH5AuthController(db,{} as any);const result=await controller.legal();
 assert.deepEqual(requested,['terms','privacy']);assert.deepEqual(result.documents.map(d=>d.type),['terms','privacy']);
});

test('legal cooperation reads allow only the exact collection, detail, thumbnail and shared agreement file',()=>{
 const base='/owner-h5/owners/company';
 for(const suffix of ['/cooperation-vehicles','/cooperation-vehicles/vehicle','/cooperation-vehicles/vehicle/image','/agreements/agreement/files/document']){
  assert.equal(electronicOwnerRoute('GET',base+suffix),true,suffix);
  assert.equal(electronicOwnerRoute('HEAD',base+suffix),true,suffix);
  assert.equal(electronicOwnerRoute('POST',base+suffix),false,suffix);
 }
 for(const suffix of ['/cooperation-vehicles/vehicle/image/source','/agreements','/agreements/agreement/files','/workbench','/revenue'])
  assert.equal(electronicOwnerRoute('GET',base+suffix),false,suffix);
});

test('a current legal session reads only its company’s effective cooperation vehicles and matching shared documents',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 try{
  await h.start();
  const company=await h.post('/admin/partners',{profile:{name:'合成法人合作车辆中心'},idempotencyKey:randomUUID()});
  const evidence=await h.proof(h.maker),photo=await h.proof(h.maker,'vehicle',true);
  const vin=`SYN${randomUUID().replaceAll('-','').slice(0,14).toUpperCase()}`;
  const vehicle=await h.db.vehicle.create({data:{brand:'合成',model:'合作车型',title:'合成法人合作车辆',year:2026,city:'上海',mileageKm:0,vin,status:'PUBLISHED',coverFileId:photo.id}});
  const agreement=await h.post(`/admin/partners/${company.id}/agreements`,{...command(),status:'ACTIVE',title:'合成法人当前合作协议',fileIds:[evidence.id],vehicleIds:[vehicle.id],partnerRateBps:8300});
  const mobile=`138${randomInt(10000000,99999999)}`,legal=await h.db.customer.create({data:{mobile}});
  const profile=await h.db.ownerLegalRepresentative.create({data:{ownerId:company.id,name:'合成法人',mobileHash:ownerMobileHash(mobile),maskedMobile:'138****0000',evidenceHash:'b'.repeat(64),createdBy:h.maker.id,updatedBy:h.maker.id}});
  await h.db.ownerMember.create({data:{ownerId:company.id,customerId:legal.id}});
  const raw=randomBytes(32).toString('hex'),csrfToken='synthetic-legal-cooperation-csrf';
  await h.db.ownerH5Session.create({data:{id:tokenHash(raw),customerId:legal.id,csrfToken,expiresAt:new Date(Date.now()+3600000),identitySnapshot:{mode:'ELECTRONIC_LEGAL',owners:[{ownerId:company.id,legalRevision:profile.revision,legalMobileHash:profile.mobileHash}]}}});
  process.env.NEW_ORDER_CONTRACT_MODE='ELECTRONIC';
  const login={id:legal.id,headers:{Origin:h.origin,Cookie:'owner_h5_session='+raw,'X-CSRF-Token':csrfToken}};
  const base=`/owner-h5/owners/${company.id}`,listPath=base+'/cooperation-vehicles',detailPath=listPath+'/'+vehicle.id;
  const list=await h.get(listPath+'?effectiveOnly=true',login);
  assert.equal(list.total,1);assert.equal(list.items[0].vinSuffix,vin.slice(-6));assert.equal('vin' in list.items[0],false);
  const detail=await h.get(detailPath,login);
  assert.equal(detail.vehicleId,vehicle.id);assert.equal(detail.vin,vin);
  assert.equal(detail.agreement.versionId,agreement.currentVersion.id);assert.equal(detail.agreement.partnerRateBps,8300);
  assert.equal(detail.agreement.files[0].id,evidence.id);
  const image=await fetch(h.base+'/api'+detailPath+'/image',{headers:login.headers});
  assert.equal(image.status,200,image.ok?'':await image.text());
  assert.match(image.headers.get('content-type')||'',/^image\/jpeg/);
  const documentPath=`${base}/agreements/${detail.agreement.id}/files/${evidence.id}`;
  const document=await fetch(h.base+'/api'+documentPath,{headers:login.headers});
  assert.equal(document.status,200,document.ok?'':await document.text());
  assert.match(document.headers.get('content-type')||'',/^application\/pdf/);
  await h.reject(listPath+'/other-vehicle',undefined,login,'NOT_FOUND');
  await h.reject(documentPath.replace(evidence.id,photo.id),undefined,login,'NOT_FOUND');
  await h.reject(listPath.replace(company.id,'other-company'),undefined,login,'NOT_FOUND');
  await h.reject(documentPath.replace(company.id,'other-company'),undefined,login,'NOT_FOUND');
  assert.equal((await h.reject(listPath,{},login)).status,404);
  await h.db.partnerAgreementVersion.update({where:{id:agreement.currentVersion.id},data:{validUntil:'2000-01-01'}});
  assert.equal((await h.get(listPath+'?effectiveOnly=false',login)).total,0);
  await h.reject(detailPath,undefined,login,'NOT_FOUND');
  await h.reject(documentPath,undefined,login,'NOT_FOUND');
  await h.db.ownerLegalRepresentative.update({where:{ownerId:company.id},data:{revision:{increment:1}}});
  await h.reject(listPath,undefined,login,'SESSION_EXPIRED');
  assert.equal(h.externalCalls,0);assert.equal(h.realSmsSends,0);
 }finally{await h.close();}
});

test('a bound company viewer can match the effective vehicle agreement to its shared version through HTTP',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 try{
  await h.start();
  const company=await h.post('/admin/partners',{profile:{name:'合成合作商中心'},idempotencyKey:randomUUID()});
  const evidence=await h.proof(h.maker),vin=`SYN${randomUUID().replaceAll('-','').slice(0,14).toUpperCase()}`;
  const photo=await h.proof(h.maker,'vehicle',true);
  const vehicle=await h.db.vehicle.create({data:{brand:'合成',model:'合作车型',title:'合成合作车辆',year:2026,city:'上海',mileageKm:0,vin,status:'PUBLISHED',coverFileId:evidence.id,mediaFileIds:[photo.id]}});
  const agreement=await h.post(`/admin/partners/${company.id}/agreements`,{...command(),status:'ACTIVE',title:'合成当前合作协议',fileIds:[evidence.id],vehicleIds:[vehicle.id],partnerRateBps:8000});
  const mobile=`139${randomInt(10000000,99999999)}`,anonymous={id:'anonymous',headers:{Origin:h.origin}};
  const invite=await h.post(`/admin/partners/${company.id}/company-admin/invitation`,{...command(),mobile});
  const previewed=await h.post('/owner-h5/auth/invitation/preview',{mobile,invitationCode:invite.invitationCode},anonymous);
  await h.post('/owner-h5/auth/invitation/confirm',{previewToken:previewed.previewToken,consents:['terms','privacy'].map(type=>({documentId:h.docs[type].id,version:h.docs[type].version}))},anonymous);
  const login=await h.ownerLogin(mobile),base=`/owner-h5/owners/${company.id}`;
  const view=await h.get(`${base}/cooperation-vehicles?effectiveOnly=true`,login),shared=await h.get(`${base}/agreements`,login);
  assert.equal(view.total,1);const row=view.items[0];
  assert.equal(row.vehicleId,vehicle.id);assert.equal(row.agreementVersionId,agreement.currentVersion.id);
  assert.equal(row.agreementVersionId,shared.items[0].versionId);assert.equal(row.partnerRateBps,8000);
  assert.equal(row.vinSuffix,vin.slice(-6));assert.equal('vin' in row,false);
  const detailPath=`${base}/cooperation-vehicles/${vehicle.id}`,imagePath=`${detailPath}/image`;
  assert.equal(row.imageUrl,`/owner/api${imagePath.slice('/owner-h5'.length)}`);
  const detail=await h.get(detailPath,login);
  assert.equal(detail.vehicleId,row.vehicleId);assert.equal(detail.imageUrl,row.imageUrl);
  assert.equal(detail.vin,vin);
  assert.equal(detail.agreement.versionId,row.agreementVersionId);assert.equal(detail.agreement.title,'合成当前合作协议');
  assert.deepEqual(detail.agreement.files,shared.items[0].files);
  const publicImage=await fetch(`${h.base}/api/public/media/${photo.id}`);
  const scopedImage=await fetch(`${h.base}/api${imagePath}`,{headers:login.headers});
  assert.equal(publicImage.status,200,publicImage.ok?'':await publicImage.text());
  assert.equal(scopedImage.status,200,scopedImage.ok?'':`${await scopedImage.text()} ${JSON.stringify(h.databaseErrors)}`);
  assert.match(scopedImage.headers.get('content-type')||'',/^image\/jpeg/);
  assert.match(scopedImage.headers.get('cache-control')||'',/no-store/);
  assert.deepEqual(await scopedImage.arrayBuffer(),await publicImage.arrayBuffer());
  await h.reject(imagePath,undefined,anonymous,'UNAUTHENTICATED');
  await h.reject(`${base}/cooperation-vehicles/foreign-vehicle`,undefined,login,'NOT_FOUND');
  await h.reject('/owner-h5/owners/other-company/cooperation-vehicles?effectiveOnly=true',undefined,login,'PARTNER_ACCESS_DENIED');
  await h.reject(`/owner-h5/owners/other-company/cooperation-vehicles/${vehicle.id}/image`,undefined,login,'PARTNER_ACCESS_DENIED');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'UNPUBLISHED',coverFileId:photo.id}});
  assert.equal((await h.get(detailPath,login)).imageUrl,null);
  await h.reject(imagePath,undefined,login,'NOT_FOUND');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'PUBLISHED',coverFileId:evidence.id,mediaFileIds:[]}});
  assert.equal((await h.get(detailPath,login)).imageUrl,null);
  await h.reject(imagePath,undefined,login,'NOT_FOUND');
  const storedPhoto=await h.db.storedFile.findUniqueOrThrow({where:{id:photo.id}});
  await h.db.vehicleDocumentFile.create({data:{fileId:photo.id,vehicleId:vehicle.id,category:'DRIVING_LICENSE',sourceRelativePath:'synthetic-private.jpg',sha256:storedPhoto.sha256,uploadedBy:h.maker.id}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{coverFileId:photo.id}});
  assert.equal(JSON.stringify(await h.get(detailPath,login)).includes(photo.id),false,'a candidate thumbnail URL never exposes the private file ID');
  await h.reject(imagePath,undefined,login,'NOT_FOUND');
  await h.reject(`/public/media/${photo.id}`,undefined,anonymous,'NOT_FOUND');
  await h.db.partnerAgreementVersion.update({where:{id:agreement.currentVersion.id},data:{validUntil:'2000-01-01'}});
  await h.reject(detailPath,undefined,login,'NOT_FOUND');
  await h.reject(imagePath,undefined,login,'NOT_FOUND');
  await h.db.partnerAgreementVersion.update({where:{id:agreement.currentVersion.id},data:{validUntil:null}});
  await h.db.partnerAgreementVehicle.update({where:{vehicleId:vehicle.id},data:{ownerId:'other-company'}});
  await h.reject(detailPath,undefined,login,'NOT_FOUND');
  await h.reject(imagePath,undefined,login,'NOT_FOUND');
  await h.db.partnerPortalAccess.update({where:{ownerId:company.id},data:{status:'DISABLED'}});
  await h.reject(detailPath,undefined,login,'SESSION_EXPIRED');
  assert.equal(h.externalCalls,0);
 }finally{await h.close();}
});
