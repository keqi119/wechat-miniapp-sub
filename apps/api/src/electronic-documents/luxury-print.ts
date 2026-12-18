import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import type {PrivateLayout} from './private-layout';
import {renderPrivateLayout} from './private-renderer';

type DocumentInput={archiveId:string;layout:PrivateLayout;facts:unknown};
export type PrintAttempt={
 archiveId?:string;authorityCreatedBefore:string;
 take:(input:DocumentInput)=>Awaited<ReturnType<typeof renderPrivateLayout>>;
};

// Each run opens its own serializable transaction. The first pass deliberately
// rolls back the unpublished archive/version after resolving the signers. This
// lets both passes use the same checks and the normal database-generated id.
// Only the final pass may persist the file, command receipt, audit and task.
export async function withLuxuryPrint<T>(run:(step:PrintAttempt)=>Promise<T>,render=renderPrivateLayout):Promise<T>{
 const pause=new Error('render outside transaction');
 const authorityCreatedBefore=new Date().toISOString();
 let pending:{archiveId:string;layout:PrivateLayout;fingerprint:string}|undefined;
 try{
  return await run({authorityCreatedBefore,take(input){
   pending={archiveId:input.archiveId,layout:input.layout,fingerprint:canonicalHash(input)};
   throw pause;
  }});
 }catch(error){
  if(error!==pause||!pending)throw error;
 }
 const {archiveId,layout,fingerprint}=pending;
 const pdf=await render(layout);
 const reuse:PrintAttempt={archiveId,authorityCreatedBefore,take(current){
  ensure(canonicalHash(current)===fingerprint,409,'ELECTRONIC_RENDER_SOURCE_CHANGED','排版期间订单、文书或签署资料已变化，请刷新后重新准备');
  return pdf;
 }};
 return run(reuse);
}
