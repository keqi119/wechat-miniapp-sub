import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import type {BlindBoxPackageKey} from './package-policy';

type Tx=Prisma.TransactionClient;

// Pick the newest publication before checking availability. A paused version
// must not put a different price, document set or vehicle pool back on sale.
export async function drawSalesVersions(tx:Tx){
 const versions=await tx.luxuryBlindBoxPackageVersion.findMany({
  where:{publishedAt:{not:null}},orderBy:[{packageKey:'asc'},{version:'desc'}],distinct:['packageKey'],
  select:{id:true,packageKey:true,status:true},
 });
 return versions.filter(v=>v.status==='PUBLISHED');
}

export function latestDrawPublication(tx:Tx,packageKey:BlindBoxPackageKey){
 return tx.luxuryBlindBoxPackageVersion.findFirst({
  where:{packageKey,publishedAt:{not:null}},orderBy:{version:'desc'},select:{id:true,status:true},
 });
}

// Only fresh applications follow the displayed version. Reservations that
// already reference a version still validate that specific enabled source.
export async function requireDrawSalesVersion(tx:Tx,packageKey:BlindBoxPackageKey,id:string){
 const latest=await latestDrawPublication(tx,packageKey);
 ensure(latest?.id===id&&latest.status==='PUBLISHED',409,'BLIND_BOX_PACKAGE_CHANGED','套餐版本已调整，请返回套餐页重新核对');
}
