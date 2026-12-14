import type {Prisma} from '@prisma/client';
import {currentDocuments,requireCurrentConsents,consentInput} from '../auth/consents';
import {ensure} from '../common/errors';
import {luxuryApplicationType,luxuryDrawApplicationType,requireRequestConsents} from '../luxury-maincar/application-notices';
import {flexRule} from './flex-policy';
import {blindBoxR5Texts} from './draw-release';

export const drawNotice=(ruleVersion:string)=>ruleVersion===flexRule?luxuryDrawApplicationType:luxuryApplicationType;

export async function currentDrawNotice(tx:Prisma.TransactionClient){
 const [doc]=await currentDocuments(tx,[luxuryDrawApplicationType]);
 const expected=blindBoxR5Texts.notice;
 ensure(doc.title===expected.title&&doc.content===expected.content&&doc.confirmedBy&&doc.publishedAt&&
  doc.confirmedAt<=doc.publishedAt&&doc.publishedAt<=new Date(),
  409,'DRAW_NOTICE_MISMATCH','请先核对并启用对应的随机抽卡订阅申请须知');
 return doc;
}

export async function requireDrawNotice(tx:Prisma.TransactionClient,customerId:string,stored:unknown,ruleVersion:string){
 if(ruleVersion!==flexRule)return requireRequestConsents(tx,customerId,stored);
 const latest=await currentDrawNotice(tx);
 const result=consentInput.length(1).safeParse(stored);
 ensure(result.success&&result.data[0].documentId===latest.id&&result.data[0].version===latest.version,
  409,'CONSENT_VERSION','随机抽卡订阅须知已更新，请重新核对');
 await requireCurrentConsents(tx,customerId,['terms','privacy',luxuryDrawApplicationType]);
}
