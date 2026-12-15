import {ensure} from '../common/errors';
import {validatePublishedVersion,versionSnapshot} from '../products/snapshot';

export function requireMainCarProductSnapshot(product:any){
 ensure(product?.status==='PUBLISHED'&&product.businessKind==='LUXURY_MAINCAR'&&product.publishedBy&&product.publishedAt,409,'MAINCAR_PRODUCT_UNAPPROVED','须选择已核定发布的主驾产品');
 validatePublishedVersion(product,true);
 return versionSnapshot(product);
}
