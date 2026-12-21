import {policyDisclosure,reviewPolicies,signingDisclosures} from './insurance-disclosure';
import {reviewGrant} from './signing-review';
import {customerProfileHash,requireCurrentQualification} from '../customers/qualifications';
import {inspectCheckoutStock,supplyWindow} from '../luxury-maincar/model-supply';
import {assertMainCarSnapshot} from '../luxury-maincar/policy';
import {hash} from '../common/data';
import {orderDocuments} from './settings';
import {HttpException} from '@nestjs/common';

export async function reviewChecks(tx:any,row:any,now=new Date(),reviewerId?:string){
 return (await reviewFacts(tx,row,now,reviewerId)).checks;
}

export async function reviewFacts(tx:any,row:any,now=new Date(),reviewerId?:string){
 const snapshot=assertMainCarSnapshot(row.offerSnapshot),where={customerId:row.customerId};
 const {startsAt,endsAt}=supplyWindow(row.requestedStartDate,now);
 const proof=new Map<string,string[]>();
 const [customer,verification,qualification,stock,docs,vehicle]=await Promise.all([
  tx.customer.findUniqueOrThrow({where:{id:row.customerId}}),
  tx.eSignAccount.findUnique({where,select:{realNameStatus:true,verifiedAt:true}}),
  tx.customerQualificationVersion.findFirst({where,orderBy:{revision:'desc'}}),
  inspectCheckoutStock(tx,row,snapshot,now,proof),orderDocuments(tx),
  tx.vehicle.findUniqueOrThrow({where:{id:row.vehicleId},select:{plateNumber:true,mileageKm:true,year:true,city:true}}),
 ]);
 const policyIds=proof.get(row.vehicleId);
 const insuranceIssues=stock.blockers?.filter(b=>b.target==='insurance')??[];
 let proofForSigning=null;
 if(policyIds?.length)try{
  const disclosure=await policyDisclosure(tx,row.id,row.vehicleId,policyIds);
  proofForSigning={disclosure,terms:signingDisclosures(row,disclosure)};
 }catch(e){
  const problem=e instanceof HttpException?(e.getResponse() as any)?.error:null;
  if(problem?.code!=='MAINCAR_POLICY_SOURCE')throw e;
  insuranceIssues.push({code:problem.code,target:'insurance',message:problem.message});
 }
 const policies=proofForSigning?reviewPolicies(proofForSigning.disclosure):[];
 const profile=customer.profile??{};
 let current=false;
 if(qualification?.status==='APPROVED'){
  try{await requireCurrentQualification(tx,row.customerId,qualification.id);current=true;}
  catch(e){if(!(e instanceof HttpException&&e.getStatus()===409))throw e;}
 }
 const authorized=row.credit.decision==='ACCEPT'&&docs.credit&&row.credit.documentId===docs.credit.id&&row.credit.version===docs.credit.version&&row.credit.hash===hash(docs.credit.content);
 const noticeValid=docs.ready&&docs.notice.id===row.consents[0].documentId&&docs.notice.version===row.consents[0].version;
 const checks={profileHash:customerProfileHash(customer),realName:verification?.realNameStatus==='VERIFIED'&&!!verification.verifiedAt,
  contactAddress:profile.contactAddress||'',drivingYears:customer.drivingYears,qualified:current,noticeValid,
  documents:{identityFront:profile.identityFrontFileId??null,identityBack:profile.identityBackFileId??null,drivingLicense:profile.drivingLicenseFileId??null},
  qualification:qualification?{id:qualification.id,revision:qualification.revision,status:qualification.status,
   licenseExpires:qualification.drivingLicenseExpiresAt,licenseLongTerm:qualification.drivingLicenseLongTerm}:null,
  credit:{authorized:!!authorized,version:row.credit.version,at:row.credit.at},
  stock:{...stock,plateNumber:vehicle.plateNumber,mileageKm:vehicle.mileageKm,year:vehicle.year,city:vehicle.city},
  insurance:{checked:stock.currentValid!==undefined,covered:!!proofForSigning,disclosureHash:proofForSigning?.disclosure.hash,policies,startsAt,endsAt,currentValid:stock.currentValid??null,
   issues:insuranceIssues},signingReview:!!reviewGrant(row,reviewerId,now),transactions:process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true'};
 return {checks,proofForSigning};
}
