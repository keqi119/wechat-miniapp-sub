import type {Prisma} from '@prisma/client';
import {currentDocuments,requireCurrentConsents,consentInput} from '../auth/consents';
import {ensure} from '../common/errors';
import {luxuryApplicationType,luxuryDrawApplicationType,requireRequestConsents} from '../luxury-maincar/application-notices';
import {flexRule} from './flex-policy';

export const drawNotice=(ruleVersion:string)=>ruleVersion===flexRule?luxuryDrawApplicationType:luxuryApplicationType;

export async function requireDrawNotice(tx:Prisma.TransactionClient,customerId:string,stored:unknown,ruleVersion:string){
 if(ruleVersion!==flexRule)return requireRequestConsents(tx,customerId,stored);
 const [latest]=await currentDocuments(tx,[luxuryDrawApplicationType]);
 const result=consentInput.length(1).safeParse(stored);
 ensure(result.success&&result.data[0].documentId===latest.id&&result.data[0].version===latest.version,
  409,'CONSENT_VERSION','随机抽卡订阅须知已更新，请重新核对');
 await requireCurrentConsents(tx,customerId,['terms','privacy',luxuryDrawApplicationType]);
}
