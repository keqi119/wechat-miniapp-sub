import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {catalogHeads} from './catalog-settings';

// A single choice for edits and release. Another family's draft must not
// silently take precedence between saving the scope and publishing it.
export async function releaseBase(tx:Prisma.TransactionClient,productId:string){
 const offers=await tx.mainCarOfferVersion.findMany({where:{productVersion:{productId},status:{in:['PUBLISHED','DRAFT']}},
   include:{productVersion:{select:{productId:true}}},orderBy:[{publishedAt:'desc'},{createdAt:'desc'},{id:'desc'}]});
 const current=catalogHeads(offers.filter(row=>row.status==='PUBLISHED'))[0];
 const drafts=offers.filter(row=>row.status==='DRAFT'&&!offers.some(other=>other.offerId===row.offerId&&other.version>row.version));
 ensure(drafts.length<=1,409,'MAINCAR_RELEASE_AMBIGUOUS','存在多个商品草稿，请在履约与换用中核对要发布的版本');
 const base=drafts[0]??current;
 ensure(base,409,'MAINCAR_RELEASE_SOURCE','尚未设置履约与换用，请先配置主驾商品');
 return {base,current};
}
