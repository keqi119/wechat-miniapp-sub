import {ensure} from '../common/errors';
import {accountHash,assertAccountFrozen} from './revenue-types';

export function monthPeriod(month:string){
 const [year,m]=month.split('-').map(Number);
 return {periodStart:new Date(Date.UTC(year,m-1,1)),periodEnd:new Date(Date.UTC(year,m,1))};
}
export async function monthlyParties(tx:any,preview:{agreement:{archiveVersionId:string;ownerId:string}}){
 const {archiveVersionId,ownerId}=preview.agreement;
 const archive=await tx.archiveVersion.findUnique({where:{id:archiveVersionId},select:{partiesSnapshot:true,contractNumber:true}});
 const parties=Array.isArray(archive?.partiesSnapshot)?archive.partiesSnapshot:[];
 const owners=parties.filter((p:any)=>p.role==='OWNER'),platforms=parties.filter((p:any)=>p.role==='PLATFORM');
 ensure(owners.length===1&&platforms.length===1&&owners[0].partyId===ownerId&&platforms[0].partyId&&
  owners[0].name?.trim()&&platforms[0].name?.trim(),409,'C04_PARTIES','合作归档缺少唯一的双方主体信息，请核查原签约文件');
 return {ownerName:owners[0].name,platformName:platforms[0].name,platformId:platforms[0].partyId,contractNumber:archive.contractNumber};
}
export async function monthlyAccount(tx:any,ownerId:string,id:string){
 const account=await tx.partnerAccountVersion.findUnique({where:{id}});
 ensure(account?.ownerId===ownerId,404,'NOT_FOUND','收款对象不属于本合作商');
 assertAccountFrozen(account,id,accountHash(account));
 const {accountName,bankName,accountNumber,version}=account;
 return {accountSnapshot:{id,accountName,bankName,accountNumber,version},accountHash:account.contentHash};
}
