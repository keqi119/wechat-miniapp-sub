import {Worker} from 'node:worker_threads';
import {ensure,fail} from '../common/errors';
import type {PrivateLayout,layoutPrivatePdf} from './private-layout';

type Result=Awaited<ReturnType<typeof layoutPrivatePdf>>;
let active=0;
const pending:Array<()=>void>=[];

// Limit memory used by embedded CJK fonts. Waiting requests hold no database connection.
async function acquire(){
 if(active<2){active++;return;}
 ensure(pending.length<8,503,'ELECTRONIC_RENDER_BUSY','协议正在排版，请稍后重试');
 await new Promise<void>(resolve=>pending.push(resolve));
}
function release(){
 const next=pending.shift();
 if(next)next();else active--;
}
function unavailable():never{return fail(503,'ELECTRONIC_RENDER_FAILED','协议排版未完成，请重试或核对中文字体配置');}

export async function renderPrivateLayout(layout:PrivateLayout,fontPath=process.env.CONTRACT_CJK_FONT_PATH):Promise<Result>{
 ensure(fontPath,503,'CJK_FONT_REQUIRED','电子协议中文字体未配置');
 await acquire();
 let worker:Worker|undefined;
 try{
  const reply=await new Promise<any>((resolve,reject)=>{
   const file=require.resolve('./private-layout-worker');
   worker=new Worker(file,{
    execArgv:file.endsWith('.ts')?['--require',require.resolve('tsx/cjs')]:[],
    env:{CONTRACT_CJK_FONT_FACE:process.env.CONTRACT_CJK_FONT_FACE||'NotoSansCJKsc-Regular'},
    workerData:{layout,fontPath},
   });
   const timer=setTimeout(()=>reject(),90000);
   worker.once('message',resolve);
   worker.once('messageerror',()=>reject());
   worker.once('error',()=>reject());
   worker.once('exit',()=>{clearTimeout(timer);reject();});
  }).catch(unavailable);
  if(reply?.code==='ELECTRONIC_DOCUMENT_TOO_LONG')fail(409,reply.code,'电子协议页数过多，请核对明细');
  if(reply?.code==='ELECTRONIC_DOCUMENT_TOO_LARGE')fail(409,reply.code,'电子协议超过渠道文件大小限制');
  if(!(reply?.bytes instanceof Uint8Array)||!Number.isSafeInteger(reply.pageCount)||reply.pageCount<=0||
    !layout.signers.every(p=>reply.positions?.[p.role]?.length))return unavailable();
  return {buffer:Buffer.from(reply.bytes.buffer,reply.bytes.byteOffset,reply.bytes.byteLength),pageCount:reply.pageCount,positions:reply.positions};
 }finally{
  try{await worker?.terminate();}finally{release();}
 }
}
