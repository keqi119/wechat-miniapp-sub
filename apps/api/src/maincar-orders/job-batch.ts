type Stage='review'|'assignment'|'unsigned'|'signature';
export type JobCursors=Partial<Record<Stage,string>>;
type Page={take:number;cursor?:{id:string};skip?:number};

// The scheduler owns only pagination. Claims, deadlines and locks stay in
// the database. Targeted runs have no cursors and keep the original error.
export class MainCarJobBatch{
 private failed=false;
 constructor(private readonly cursors?:JobCursors){}
 async run<T extends {id:string}>(stage:Stage,take:number,load:(page:Page)=>Promise<T[]>,handle:(item:T)=>Promise<unknown>){
  const id=this.cursors?.[stage];
  let rows:T[];
  try{rows=await load(id?{take,cursor:{id},skip:1}:{take});}
  catch(error){
   if(!this.cursors)throw error;
   this.failed=true;
   return;
  }
  let failures=0;
  for(const row of rows){
   // Catch only outside each transaction. A failed item must roll back in full.
   try{await handle(row);}
   catch(error){
    if(!this.cursors)throw error;
    this.failed=true;
    failures++;
   }
  }
  if(this.cursors){
   // If an entire page is stuck, look beyond it next tick, then revisit it.
   if(failures===take)this.cursors[stage]=rows[rows.length-1].id;
   else delete this.cursors[stage];
  }
 }
 finish(){
  if(this.failed)throw new Error('主驾订单存在未完成的任务，将自动重试');
 }
}
