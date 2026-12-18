import {parentPort,workerData} from 'node:worker_threads';
import {layoutPrivatePdf} from './private-layout';

// No network clients, application configuration or database modules in this worker.
// Never include input, stack traces, paths or font parser diagnostics in a reply.
if(parentPort){
 const channel=parentPort;
 const {layout,fontPath}=workerData;
 layoutPrivatePdf(layout,fontPath).then(({buffer,...meta})=>{
  const bytes=Uint8Array.from(buffer);
  channel.postMessage({bytes,...meta},[bytes.buffer]);
 }).catch((error:unknown)=>{
  const code=(error as any)?.getResponse?.()?.error?.code;
  channel.postMessage({code:code==='ELECTRONIC_DOCUMENT_TOO_LONG'||code==='ELECTRONIC_DOCUMENT_TOO_LARGE'?code:'ELECTRONIC_RENDER_FAILED'});
 });
}
