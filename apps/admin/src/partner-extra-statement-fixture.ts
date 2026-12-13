import {checkDesignationAdjustment} from './partner-rent-adjustment-fixture.ts';
import assert from 'node:assert/strict';
import {expect,type Page} from '@playwright/test';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

export async function exerciseExtraRent(page:Page,out:string,width:number,fit:()=>Promise<void>,account:Record<string,unknown>){
 const dir=join(out,'..','extra-statement');
 await mkdir(dir,{recursive:true});
 const identity={ownerId:'owner',vehicleId:'car',vin:'TEST0000000000001',agreementVersionId:'v1',partnerRateBps:7800};
 const orderId='ND-EXTRA-1101',driveHash='8'.repeat(64);
 const base='/api/admin/partner-settlements';
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const region=page.getByRole('region',{name:'附加租金试算'});
 let requests=0,retained=false,sample:any;
 const designate={billId:'BILL-D-pilot',receivedFen:699300,serviceFen:80000,transportFen:75000,cashFen:854300,depositFen:0,
  reductionFen:399600,basisFen:299700,partnerReductionFen:311688,partnerFen:233766,platformFen:65934,minutes:null,sourceHash:'c'.repeat(64),
  intervals:[{from:'2026-11-17T10:00:00+08:00',to:'2026-11-20T10:00:00+08:00'}]};
 const retain={billId:'BILL-R-pilot',receivedFen:8325,serviceFen:0,transportFen:0,cashFen:8325,depositFen:0,
  reductionFen:0,basisFen:8325,partnerReductionFen:0,partnerFen:6494,platformFen:1831,minutes:120,sourceHash:'f'.repeat(64),
  intervals:[{from:'2026-11-17T10:00:00+08:00',to:'2026-11-17T12:00:00+08:00'}]};
 const facts=()=>({kind:retained?'RETENTION':'DESIGNATION',line:retained?retain:designate,assignmentId:retained?'LEG-B':'LEG-A'});
 let posting:Record<string,string>={state:'ELIGIBLE',month:'2026-11'},status='DRAFT';
 await page.route('**/admin/partners/owner/additional-rent?*',async route=>{
  const {kind,line,assignmentId}=facts();
  assert.deepEqual(Object.fromEntries(new URL(route.request().url()).searchParams),{vehicleId:'car',agreementVersionId:'v1',assignmentId});
  return route.fulfill({json:{...identity,assignmentId,driveHash,orderId,result:{kind,state:'READY',line,posting}}});
 });
 await page.route('**/admin/partner-settlements**',async route=>{
  const r=route.request(),path=new URL(r.url()).pathname.slice(base.length);
  const {kind,line,assignmentId}=facts(),id='c04-'+assignmentId;
  const header={id,ownerId:'owner',periodStart:'2026-11-01',periodEnd:'2026-12-01',status,createdBy:'maker',
   createdAt:'2026-12-09T01:00:00Z',accountSnapshot:account,revision:status==='DRAFT'?0:1,payableAmount:line.partnerFen,
   explanation:'2026-11 指定和留用租金分成 · 1 项'};
  if(path==='/owners/owner/additional-rent'){
   requests++;
   const {idempotencyKey,...body}=r.postDataJSON();assert.ok(idempotencyKey);
   assert.deepEqual(body,{accountVersionId:'verified',revision:0,items:[{kind,sourceHash:line.sourceHash,vehicleId:'car',agreementVersionId:'v1',assignmentId}]});
   return route.fulfill({json:header});
  }
  if(path==='')return route.fulfill({json:[header]});
  if(path==='/'+id+'/submit'){status='SUBMITTED';return route.fulfill({json:header});}
  if(path!=='/'+id)return route.fallback();
  const decision={id:retained?'RETENTION-01':'B07-01',sourceId:'SOURCE-1',sourceHash:'1'.repeat(64),decidedAt:'2026-11-20T03:00:00Z',
   ...(!retained&&{proposalId:'PROPOSAL-1',checkoutId:'CHECKOUT-1',offerId:'OFFER-1',
    lines:[{key:'rent',paidFen:699300,refundFen:399600,costFen:299700},{key:'service',paidFen:80000,refundFen:0,costFen:80000},
     {key:'transport',paidFen:75000,refundFen:0,costFen:75000}],
    obligations:[{id:'REFUND-01',amountFen:399600,confirmedAt:'2026-11-20T03:00:00Z',sourceHash:'b'.repeat(64)}]})};
  const preview={orderId,additional:line,kind,decision,postedMonth:'2026-11',
   agreement:{...identity,number:'C03-101',version:1,plateNumber:'沪·示例01',statementDay:5,
    startsAt:'2026-10-01T01:00:00Z',endsAt:'2027-10-01T01:00:00Z',paymentTerms:'双方确认后 7 个工作日内付款',taxBasis:'含税',
    invoiceTerms:'按约开票',signedSha256:'f'.repeat(64)},
   payments:[{id:'PAY-01',paymentId:'PAY-01',sourceHash:'1'.repeat(64),kind:'CASH',amountFen:line.cashFen,
    occurredAt:retained?'2026-11-21T01:00:00Z':'2026-11-03T01:00:00Z'}],
   handover:{assignmentId,deliveryId:'OUT-01',returnId:'RETURN-01',receiptId:'REF-01',archiveIds:['ARCHIVE-01'],digest:driveHash}};
  const detail={...header,payments:[],feedback:[],c04:{status,statementHash:'e'.repeat(64)},
   lines:[{id:'line',category:'REVENUE',sourceType:'C03_ADDITIONAL',payableAmount:line.partnerFen,sourceShareAmount:line.basisFen,evidenceFileIds:[],
    sourceSnapshot:{preview,evidence:[],parties:{ownerName:'合成合作商',platformName:'合成平台',contractNumber:'C01-101'}}}]};
  if(!retained)sample=detail;
  return route.fulfill({json:detail});
 });
 for(const r of [false,true]){
  retained=r;status='DRAFT';
  const title=r?'留用':'指定',button='编制'+title+'分成单',tag=r?'retain':'assign';
  const refresh=()=>click('试算'+title+'租金');
  await page.goto('http://localhost/?rent='+tag);
  posting={state:'OPEN',month:'2026-11'};await refresh();await expect(region).toContainText('收款月尚未结束');
  await expect(region.getByRole('button',{name:button})).toHaveCount(0);
  posting={state:'CLAIMED'};await refresh();await expect(region).toContainText('已制单');
  posting={state:'ELIGIBLE',month:'wrong'};await refresh();await expect(region.getByRole('alert')).toContainText('归集');
  posting={state:'ELIGIBLE',month:'2026-11'};
  await refresh();await click(button);
  await page.getByLabel('已复核收款账户',{exact:true}).selectOption('verified');
  await fit();await region.screenshot({path:join(dir,tag+'-draft-'+width+'.png')});
  await click('生成分成草稿');await page.getByRole('link',{name:'打开分成草稿'}).click();
  const sheet=page.locator('.c04-statement');
  await expect(sheet).toContainText(r?'原车留用附加租金':'付费指定租金');
  await expect(sheet).not.toContainText('固定保底');await expect(sheet).not.toContainText('待核参考额');
  for(const v of r?['120 分钟','¥64.94','¥83.25','¥18.31','超期']:['¥6,993.00','¥3,996.00','¥2,997.00','¥2,337.66','¥800.00','¥750.00','¥659.34']){
   await expect(sheet).toContainText(v);
  }
  await click('提交结算复核');await click('提交待对账');
  await expect(sheet).toContainText('待双方确认');await fit();
  await sheet.screenshot({path:join(dir,tag+'-sheet-'+width+'.png')});
  await sheet.getByText('核对原签、交接与收款').click();await fit();
  const paper=page.locator('.c04-paper');
  for(const v of ['PAY-01','OUT-01','RETURN-01',r?'RETENTION-01':'B07-01',r?'BILL-R-pilot':'REFUND-01']){
   await expect(sheet).toContainText(v);await expect(paper).toContainText(v);
  }
  await expect(paper).not.toContainText('0000000000001234');await expect(paper).toContainText('本次核对金额');
  if(width===1440){
   await page.emulateMedia({media:'print'});await page.locator('body').evaluate(e=>e.classList.add('c04-printing'));
   await expect(paper).toBeVisible();
   await page.pdf({path:join(dir,'C04-'+tag+'-synthetic.pdf'),format:'A4',margin:{top:'14mm',left:'16mm',right:'16mm',bottom:'14mm'}});
   await page.emulateMedia({media:'screen'});
  }
 }
 assert.equal(requests,2);
 await checkDesignationAdjustment(page,out,width,fit,sample);
}
