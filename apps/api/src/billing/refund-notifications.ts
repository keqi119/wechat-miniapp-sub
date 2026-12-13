// Do not let simultaneous callbacks for one payment all open SERIALIZABLE
// snapshots before the first one has committed. This is local backpressure,
// never an idempotency decision. Every notification still re-reads the refund,
// checks the channel evidence and takes the database locks for other workers.
const waiting=new WeakMap<object,Map<string,Promise<void>>>();
export async function serialRefundNotification<T>(db:object,paymentId:string,operation:()=>Promise<T>):Promise<T>{
 let queue=waiting.get(db);
 if(!queue){queue=new Map();waiting.set(db,queue);}
 const before=queue.get(paymentId);
 let release!:()=>void;
 const current=new Promise<void>(done=>{release=done;});
 queue.set(paymentId,current);
 try{
  if(before)await before;
  return await operation();
 }finally{
  if(queue.get(paymentId)===current)queue.delete(paymentId);
  release();
 }
}
