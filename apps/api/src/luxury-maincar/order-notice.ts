import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {hash} from '../common/data';
import {ensure} from '../common/errors';

type OrderNotice={type:string;title:string;content:string};
// LA-20261219-01 is reviewed independently of the legacy application and the credit notice.
// Registering a draft, publishing a version and binding the live version are separate steps.
const digest='7b4d59359526a1580ef0ef9859231a42fa946dbd32afa5b899fdc5b821f87595';
export function approvedOrderNotice<T extends OrderNotice>(doc:T|null|undefined):doc is T{
 return !!doc&&doc.type==='luxury-application'&&doc.title==='宁达汽车豪车订阅下单须知'&&
  typeof doc.content==='string'&&hash(doc.content)===digest;
}
export function mainCarOrderNotice():OrderNotice{
 let source:OrderNotice|undefined;
 try{source=JSON.parse(readFileSync(join(__dirname,'order-notice-r8.json'),'utf8'));}
 catch{/* Never expose text, paths or file system errors to the client. */}
 ensure(approvedOrderNotice(source),409,'MAINCAR_ORDER_NOTICE_MISSING','请核对主驾下单须知版本和正文。');
 return {type:source.type,title:source.title,content:source.content};
}
