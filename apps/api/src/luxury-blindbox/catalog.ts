import {Controller,Get,Header,HttpException,Inject,Req} from '@nestjs/common';
import {flexRule,flexTerms} from './flex-policy';
import {arrangeCatalog,settingsFor} from '../luxury-maincar/catalog-settings';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {luxuryAppId} from '../business-scope/policy';
import {resolveMiniappAppId} from '../integrations/miniapp-config';
import {blindBoxPackageKey,type BlindBoxPackageSnapshot} from './package-policy';
import {publishedDrawAlbum} from './package-album';
import {readPublishedBlindBoxPackage} from './package-service';

export function blindBoxCatalogView(id:string,source:BlindBoxPackageSnapshot){
 const {packageKey:key,version,name,monthlyFen,depositFen,minimumRentFen,validityMonths,minimumMonths,minimumSegmentMonths,kilometersPerMonth,excessMileageFen}=source;
 const scarceGroups=new Set(source.poolMappings.filter(row=>row.scarce).map(row=>row.groupKey));
 const models=source.scope.map(group=>({
  key:group.key,label:group.label,years:[...new Set(group.years.map(row=>row.year))].sort((a,b)=>a-b),scarce:scarceGroups.has(group.key),
 }));
 return {id,key,version,name,ruleVersionId:source.ruleVersionId,monthlyFen,depositFen,minimumRentFen,validityMonths,minimumMonths,minimumSegmentMonths,kilometersPerMonth,excessMileageFen,models,
  ...(source.ruleVersionId===flexRule?{tiers:[3,6,12].map(flexTerms),
   designatedModels:source.designatedScope.map(({year,label})=>({year,label})),randomYearCount:source.poolMappings.length}:{}),
  ...(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true'?{packageHash:source.snapshotHash,canApply:true}:{canApply:false})};
}

@Controller('public/luxury/blind-box/packages')
export class LuxuryBlindBoxCatalogController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Get()
 @Header('Cache-Control','no-store')
 list(@Req() request:Parameters<typeof resolveMiniappAppId>[0]){
  ensure(resolveMiniappAppId(request)===luxuryAppId,404,'NOT_FOUND','商品不存在');
  if(process.env.LUXURY_BLIND_BOX_CATALOG_ENABLED!=='true')return {items:[]};
  return this.db.serial(async tx=>{
   const rows=await tx.luxuryBlindBoxPackageVersion.findMany({
    where:{packageKey:{in:blindBoxPackageKey.options},status:'PUBLISHED'},select:{id:true,packageKey:true},
   });
   const items=[];
   const ordered=arrangeCatalog(blindBoxPackageKey.options,key=>key,await settingsFor(tx,'DRAW'));
   for(const key of ordered){
    const row=rows.find(item=>item.packageKey===key);
    if(!row)continue;
    try{
     const product=blindBoxCatalogView(row.id,await readPublishedBlindBoxPackage(tx,row.id));
     const album=await publishedDrawAlbum(tx,key);
     items.push(album?{...product,album}:product);
    }catch(error){
     if(!(error instanceof HttpException)||error.getStatus()!==409)throw error;
     // An unpublished or inconsistent source is removed from the catalogue.
    }
   }
   return {items};
  });
 }
}
