import assert from 'node:assert/strict';
import {expect,type Page} from '@playwright/test';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

type Visit=(id:string,actor?:string)=>Promise<void>;
type R=Record<string,any>;
export async function checkRecovery(page:Page,previous:string,width:number,visit:Visit,fit:()=>Promise<void>,negative:R,positive:R){
 const out=join(previous,'..','partner-c04-v147');
 await mkdir(out,{recursive:true});
 await page.emulateMedia({media:'screen'});
 const original=negative.c04.statementHash,other=positive.c04.statementHash;
 const base='/api/admin/partner-settlements/';
 const records:R[]=[],writes:R[]=[];
 let uploaded=0;
 const activity=()=>{
  const returnedFen=records[0]?.review?140000:0,offsetFen=records[1]?.review?60000:0;
  const reviewFen=records.at(-1)?.review?0:records.at(-1)?.amountFen||0,outstandingFen=200000-returnedFen-offsetFen;
  const phase=reviewFen?'IN_REVIEW':!outstandingFen?'RECOVERED':returnedFen?'PARTIAL':'OPEN';
  return {phase,returnedFen,offsetFen,reviewFen,outstandingFen};
 };
 const row=()=>{
  const progress=activity();
  return {...negative,id:'recover',revision:3+records.length+records.filter(r=>r.review).length,
   status:progress.outstandingFen?'OFFSET_REQUIRED':'RECOVERED',
   c04:{...negative.c04,recoveryProgress:progress,recoveries:records}};
 };
 const target=()=>{
  const ready=activity().offsetFen>0;
  const balance={totalFen:100000,paidFen:ready?40000:0,unpaidFen:ready?0:100000,inFlightFen:0,
   offsetFen:ready?60000:0,pendingOffsetFen:ready?0:60000,phase:ready?'SETTLED':'OFFSET_REVIEW'};
  return {...positive,id:'target',status:ready?'SETTLED':'APPROVED',
   lines:positive.lines.map((l:R)=>({...l,sourceSnapshot:{...l.sourceSnapshot,preview:{...l.sourceSnapshot.preview,
    agreement:{...l.sourceSnapshot.preview.agreement,plateNumber:'沪·示例02',vin:'TEST0000000000002'}}}})),
   c04:{...positive.c04,confirmation:{...negative.c04.confirmation,documentNumber:'DEMO-OFFSET-1'},status:'VERIFIED',balance:{...balance,lines:[{...balance,lineId:positive.lines[0].id}]},transfers:[],offsets:records.slice(1)}};
 };
 await page.route('**/admin/partner-settlements/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.slice(base.length);
  if(request.method()==='GET'){
   if(path==='recover')return route.fulfill({json:row()});
   if(path==='target')return route.fulfill({json:target()});
   if(path==='recover/recoveries/options')return route.fulfill({json:{revision:row().revision,statementHash:original,
    availableFen:activity().outstandingFen,
    returns:[{paymentId:'p',paymentLineId:'initial',availableFen:1500000,reference:'DEMO-IN-2026',paidAt:'2026-12-05T10:00:00+08:00',plateNumber:'沪·示例01'}],
    targets:[{targetId:'target',targetHash:other,targetLineId:'correction-1',targetMonth:'2026-11',plateNumber:'沪·示例02',
     targetRevision:3,documentNumber:'DEMO-OFFSET-1',availableFen:100000,targetDueOn:null,targetDueBasis:null}]}});
  }else if(path==='owners/owner/files'){
   const n=++uploaded;
   return route.fulfill({json:{id:'f'+n,name:'测试原件-'+n+'.pdf',mimeType:'application/pdf'}});
  }else if(path==='recover/recoveries'){
   const body=request.postDataJSON();writes.push(body);const ix=records.length+1;
   records.push({...body,id:'op'+ix,settlementId:'recover',entryHash:String(ix).repeat(64),version:ix,recordedBy:'operator',uploaders:['operator'],
    linked:{sourceDocumentNumber:'C04-11-C',sourceReference:'DEMO-IN-2026',sourceSettlementId:'c04-demo',sourcePaidAt:'2026-12-05T10:00:00+08:00',targetDocumentNumber:'DEMO-OFFSET-1'}});
   return route.fulfill({json:{recoveryId:'op'+ix,revision:row().revision}});
  }else if(path==='recover/recoveries/op'+records.length+'/review'){
   const body=request.postDataJSON();writes.push(body);
   records.at(-1)!.review={decision:body.decision,reason:body.reason,createdAt:'2026-12-13T06:00:00Z'};
   return route.fulfill({json:{recoveryId:records.at(-1)!.id,revision:row().revision}});
  }
  return route.fallback();
 });
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const field=(name:string)=>page.getByLabel(name,{exact:true});
 const sheet=page.locator('.c04-statement');
 const upload=async(index:number,n:number)=>{
  await page.locator('input[type=file]:visible').nth(index).setInputFiles({name:'测试原件-'+n+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-SYNTHETIC-'+n)});
  await expect(page.getByText('测试原件-'+n+'.pdf',{exact:true})).toBeVisible();
 };
 await visit('recover','reader');await expect(page.getByRole('button',{name:'核对处理来源'})).toHaveCount(0);
 for(const i of [0,1]){
  const label=i?'抵销':'返还';
  await visit('recover');await click('核对处理来源');await click('登记'+label);
  await field('处理依据').selectOption('BILATERAL');
  await field('依据编号').fill('B-0'+i);
  await field('依据生效时间').fill('2026-12-11T12:00');
  await field('返还约定到期日').fill('2026-12-12');
  if(i){
   await field('应付明细到期日').fill('2026-12-12');await field('到期日依据').fill('合成约定的付款日期');
  }
  await field('本次金额（元）').fill(i?'600.01':'2000.01');
  await field(i?'抵销执行编号':'到账回单号').fill(i?'SET-2026':'RETURN-2026');
  await field('实际执行时间').fill('2026-12-12T10:30');
  await field('处理说明').fill(i?'双方确认以应付部分抵销':'合作商返还已到账');
  await upload(0,i*2+1);await upload(1,i*2+2);
  await click('提交独立复核');await expect(page.getByText(/超过本次可处理金额/).first()).toBeVisible();
  assert.equal(writes.length,i*2);
  await field('本次金额（元）').fill(i?'600':'1400');
  const form=page.locator('.c04-recovery-editor');
  await expect(form).toContainText(i?'¥0.00':'¥600.00');await fit();
  await form.screenshot({path:join(out,(i?'offset':'return')+'-'+width+'.png')});
  await click('提交独立复核');
  await expect(sheet).toContainText('调减待复核');
  await expect(page.getByRole('button',{name:'复核'+label})).toHaveCount(0);
  const saved=writes[i*2];
  assert.equal(saved.statementHash,original);assert.equal(saved.revision,3+i*2);assert.equal(saved.amountFen,i?60000:140000);
  assert.equal(saved.kind,i?'OFFSET':'RETURN');assert.equal(saved.paymentId,i?undefined:'p');assert.equal(saved.targetId,i?'target':undefined);
  assert.equal(saved.targetHash,i?other:undefined);assert.ok(saved.idempotencyKey);assert.equal(saved.executedAt,'2026-12-12T10:30:00+08:00');
  assert.deepEqual(saved.basisFileIds,['f'+(i*2+1)]);assert.deepEqual(saved.evidenceFileIds,['f'+(i*2+2)]);
  if(i){
   await visit('target','reviewer');await expect(sheet).toContainText('抵销待复核');
   await expect(page.getByRole('button',{name:'登记付款申请'})).toHaveCount(0);
  }
  await visit('recover','reviewer');await click('复核'+label);
  await field('审核结论').selectOption('APPROVE');await field('核对说明').fill('原件、处理依据和实际金额一致');
  await click('保存复核结果');await expect(sheet).toContainText(i?'调减已结清':'调减部分处理');
  assert.equal(writes[i*2+1].entryHash,String(i+1).repeat(64));assert.equal(writes[i*2+1].revision,4+2*i);
 }
 await expect(sheet).toContainText('¥1,400.00');await expect(sheet).toContainText('¥600.00');
 await expect(sheet).not.toContainText('未自动抵销');await expect(page.getByRole('button',{name:'核对处理来源'})).toHaveCount(0);
 await expect(page.locator('.c04-paper')).toContainText('已核实返还');await fit();
 await sheet.screenshot({path:join(out,'closed-'+width+'.png')});
 if(width===1440){
  await page.emulateMedia({media:'print'});await page.locator('body').evaluate(el=>el.classList.add('c04-printing'));
  await page.pdf({path:join(out,'recovery.pdf'),format:'A4',margin:{top:'14mm',left:'16mm',right:'16mm',bottom:'14mm'}});
  await page.emulateMedia({media:'screen'});
 }
 await visit('target','reviewer');await expect(sheet).toContainText('含抵销，已结清');
 await expect(sheet).toContainText('待付 ¥0.00');await expect(sheet).not.toContainText('待付 ¥600.00');
 await expect(sheet).toContainText('¥400.00');await expect(sheet).toContainText('¥600.00');
 await expect(sheet.locator('.c04-entry')).toContainText('C04-11-C');
 await expect(sheet.locator('.c04-entry')).not.toContainText('DEMO-OFFSET-1');
 await fit();await sheet.screenshot({path:join(out,'settled-'+width+'.png')});
}
