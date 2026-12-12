import {Controller,Get,Inject,Param,Query,Req,Res} from '@nestjs/common';
import {OwnerH5Service,type CompanyCooperationAccess} from '../owner-h5/service';
import {streamFile} from '../files/storage';
import {readableFileName} from '../files/filename';

function displayAgreement<T extends {title:string;files:{name:string}[]}>(item:T){
 return{...item,title:readableFileName(item.title),files:item.files.map(file=>({...file,name:readableFileName(file.name)}))};
}
function cooperationAccess(request:any):CompanyCooperationAccess{
 return request.ownerH5Customer
  ?{legalSessionId:request.ownerH5Session.id,legalCustomerId:request.ownerH5Customer.id}
  :request.partnerPortalSession;
}

@Controller('owner-h5/owners/:ownerId')
export class PartnerSimplePortalController {
 constructor(@Inject(OwnerH5Service)private service:OwnerH5Service){}
 @Get('agreements')async agreements(@Req()request:any,@Param('ownerId')ownerId:string){const result=await this.service.portalAgreements(request.partnerPortalSession,ownerId);return{...result,items:result.items.map(displayAgreement)};}
 @Get('cooperation-vehicles')async vehicles(@Req()request:any,@Param('ownerId')ownerId:string,@Query()query:any){const result=await this.service.portalVehicles(cooperationAccess(request),ownerId,query);return{...result,items:result.items.map(item=>({...item,agreementTitle:readableFileName(item.agreementTitle)})),agreements:result.agreements.map(item=>({...item,title:readableFileName(item.title)}))};}
 @Get('cooperation-vehicles/:vehicleId')async vehicle(@Req()request:any,@Param('ownerId')ownerId:string,@Param('vehicleId')vehicleId:string){
  const result=await this.service.portalVehicle(cooperationAccess(request),ownerId,vehicleId);
  return{...result,agreementTitle:readableFileName(result.agreementTitle),agreement:displayAgreement(result.agreement)};
 }
 @Get('cooperation-vehicles/:vehicleId/image')async vehicleImage(@Req()request:any,@Param('ownerId')ownerId:string,@Param('vehicleId')vehicleId:string,@Res()response:any){
  const file=await this.service.portalVehicleImage(cooperationAccess(request),ownerId,vehicleId);
  return streamFile(file,response,{relativeToStorageRoot:true});
 }
 @Get('agreements/:agreementId/files/:fileId')async file(@Req()request:any,@Param('ownerId')ownerId:string,@Param('agreementId')agreementId:string,@Param('fileId')fileId:string,@Res()response:any){
  const file=await this.service.portalAgreementFile(cooperationAccess(request),ownerId,agreementId,fileId);
  return streamFile(file,response,{relativeToStorageRoot:true});
 }
}
