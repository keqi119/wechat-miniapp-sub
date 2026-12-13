import assert from 'node:assert/strict';
import {expect,type Page} from '@playwright/test';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

export async function exerciseBaseRent(page:Page,out:string,width:number,fit:()=>Promise<void>,account:Record<string,unknown>){
 const dir=join(out,'..','base-statement');
 await mkdir(dir,{recursive:true});
 const day=86400000;
 const identity={ownerId:'owner',vehicleId:'car',vin:'TEST0000000000001',agreementVersionId:'v1',partnerRateBps:7800};
 const orderId='ND-TEST-1101',assignmentId='DRIVE-A',sourceHash='c'.repeat(64),common={...identity,mode:'REVENUE_SHARE',source:'MAIN'};
 const lines=[{...common,assignmentId,digest:'a'.repeat(64),from:'2026-11-01T02:00:00Z',to:'2026-11-11T02:00:00Z',
   durationMs:10*day,basisFen:1000000,partnerFen:780000,platformFen:220000},
  {...common,assignmentId:'DRIVE-B',digest:'b'.repeat(64),from:'2026-11-18T02:00:00Z',to:'2026-12-08T02:00:00Z',
   durationMs:20*day,basisFen:2000000,partnerFen:1560000,platformFen:440000}];
 const month={state:'READY',month:1,billId:'ND-BILL-101',billSequence:1,lines,sourceHash,usedMs:30*day,coveredMs:30*day,
  grossFen:3000000,cashFen:3000000,depositFen:0,vehicleMs:30*day,basisFen:3000000,partnerFen:2340000};
 const preview={orderId,month,postedMonth:'2026-11',agreement:{...identity,number:'C03-101',version:1,startsAt:'2026-10-01T01:00:00Z',endsAt:'2027-10-01T01:00:00Z',plateNumber:'沪·示例01',statementDay:5,
   paymentTerms:'双方确认后 7 个工作日内付款',taxBasis:'含税',invoiceTerms:'按约开票',signedSha256:'f'.repeat(64)},
  payments:[{id:'RCPT-01',paymentId:'ND-CASH-101',sourceHash:'1'.repeat(64),kind:'CASH',amountFen:3000000,occurredAt:'2026-11-01T01:00:00Z'}],
  handover:lines.map((l,i)=>({assignmentId:l.assignmentId,deliveryId:'OUT-0'+(i+1),returnId:'RETURN-0'+(i+1),
   receiptId:'REF-0'+(i+1),archiveIds:['ARCHIVE-0'+(i+1)],digest:l.digest}))};
 const header={id:'c04-base',ownerId:'owner',periodStart:'2026-11-01',periodEnd:'2026-12-01',status:'DRAFT',createdBy:'maker',
  createdAt:'2026-12-09T01:00:00Z',accountSnapshot:account,revision:0,payableAmount:2340000,explanation:'2026-11 基础月租分成 · 1 项'};
 let posting:Record<string,string>={state:'ELIGIBLE',month:'2026-11'},requests=0,accounts=0;
 const base='/api/admin/partner-settlements';
 await page.route('**/admin/partners/owner/service-rent?*',async route=>{
  const r=route.request();
  assert.equal(r.method(),'GET');
  assert.deepEqual(Object.fromEntries(new URL(r.url()).searchParams),{assignmentId,vehicleId:'car',agreementVersionId:'v1'});
  return route.fulfill({json:{...identity,orderId,assignmentId,months:[{...month,posting}]}});
 });
 await page.route('**/admin/partner-settlements**',async route=>{
  const r=route.request(),path=new URL(r.url()).pathname.slice(base.length);
  if(path==='/accounts/owner'){
   accounts++;
   return route.fulfill({json:[{...account,ownerId:'owner'},{...account,id:'other',ownerId:'other'},{...account,id:'pending',status:'SUBMITTED'}]});
  }
  if(path==='/owners/owner/base-rent'){
   requests++;assert.equal(r.method(),'POST');
   const {idempotencyKey,...data}=r.postDataJSON();
   assert.ok(idempotencyKey);
   assert.deepEqual(data,{revision:0,accountVersionId:'verified',items:[{assignmentId,vehicleId:'car',agreementVersionId:'v1',month:1,sourceHash}]});
   return route.fulfill({json:header});
  }
  if(path==='/c04-base/submit'){header.status='SUBMITTED';header.revision=1;return route.fulfill({json:header});}
  if(path==='/c04-base')return route.fulfill({json:{...header,payments:[],feedback:[],c04:{status:header.status,statementHash:'e'.repeat(64)},
   lines:[{id:'base-1',category:'REVENUE',sourceType:'C03_BASE',payableAmount:2340000,sourceShareAmount:3000000,evidenceFileIds:[],
    sourceSnapshot:{preview,evidence:[],parties:{ownerName:'合成合作商',platformName:'合成平台',contractNumber:'C01-101'}}}]}});
  if(path==='')return route.fulfill({json:[header]});
  return route.fallback();
 });
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const region=page.getByRole('region',{name:'月租归集试算'});
 const refresh=()=>click('试算服务月租金');
 const button=region.getByRole('button',{name:'编制月租分成单'});
 await page.goto('http://localhost/?rent=base&as=reader');
 await refresh();await expect(region).toContainText('¥23,400.00');await expect(button).toHaveCount(0);
 await page.goto('http://localhost/?rent=base');
 for(const [state,label] of [['OPEN','收款月尚未结束'],['CHECK','核对收款'],['CLAIMED','已制单']]){
  posting=state==='OPEN'?{state,month:'2026-12'}:{state};
  await refresh();await expect(region).toContainText(label);await expect(button).toHaveCount(0);
 }
 posting={state:'ELIGIBLE',month:'2026-13'};await refresh();await expect(region.getByRole('alert')).toContainText('归集');
 await expect(button).toHaveCount(0);assert.equal(accounts,0);
 posting={state:'ELIGIBLE',month:'2026-11'};await refresh();await button.click();
 const select=page.getByLabel('已复核收款账户',{exact:true});
 await expect(select.locator('option')).toHaveCount(2);await select.selectOption('verified');
 await expect(region.locator('input[type=file]')).toHaveCount(0);await fit();
 await region.screenshot({path:join(dir,'draft-'+width+'.png')});
 await click('生成分成草稿');await page.getByRole('link',{name:'打开分成草稿'}).click();
 const sheet=page.locator('.c04-statement');
 await expect(sheet).toContainText('基础月租分成');await expect(sheet).toContainText('¥23,400.00');
 await expect(sheet).not.toContainText('固定保底');await expect(sheet).not.toContainText('待核参考额');
 await expect(sheet).toContainText('¥6,600.00');await expect(sheet).toContainText('ND-BILL-101');
 await expect(sheet).toContainText('2026-12-08 10:00');await fit();
 await sheet.screenshot({path:join(dir,'sheet-'+width+'.png')});
 await click('提交结算复核');await click('提交待对账');await expect(sheet).toContainText('待双方确认');
 await sheet.getByText('核对原签、交接与收款').click();
 for(const item of ['OUT-02','RETURN-02','ND-CASH-101','C03-101','ARCHIVE-01'])await expect(sheet).toContainText(item);
 await fit();await sheet.screenshot({path:join(dir,'traces-'+width+'.png')});
 const paper=page.locator('.c04-paper');
 await expect(paper).toContainText('合作商有权代表签署');
 await expect(paper).toContainText('ND-BILL-101');await expect(paper).not.toContainText('0000000000001234');
 if(width===1440){
  await page.emulateMedia({media:'print'});await page.locator('body').evaluate(e=>e.classList.add('c04-printing'));
  await expect(paper).toBeVisible();await expect(paper).toContainText('本次核对金额');
  await page.pdf({path:join(dir,'C04-base-synthetic.pdf'),format:'A4',margin:{top:'14mm',left:'16mm',right:'16mm',bottom:'14mm'}});
  await page.emulateMedia({media:'screen'});
 }
 assert.equal(requests,1);
}
