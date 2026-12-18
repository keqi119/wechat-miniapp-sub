import {shanghaiDay} from '../usage/rules';
import {luxuryApplicationType} from './application-notices';

/** One read per staff page. Match the public notice projection without exposing
 * any document content, applicant details or permission to start an order. */
export async function readApplicationContext(tx:any,now=new Date(),transactionsEnabled=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true'){
 const notice=await tx.legalDocument.findFirst({
  where:{type:luxuryApplicationType,status:'PUBLISHED',confirmedAt:{not:null}},
  orderBy:{version:'desc'},select:{version:true,title:true,content:true},
 });
 const valid=notice&&Number.isSafeInteger(notice.version)&&notice.version>0&&notice.title?.trim()&&notice.content?.trim();
 const noticeVersion:number|null=valid?notice.version:null;
 return {asOfDate:shanghaiDay(now),noticeVersion,transactionsEnabled};
}
export type ApplicationContext=Awaited<ReturnType<typeof readApplicationContext>>;
