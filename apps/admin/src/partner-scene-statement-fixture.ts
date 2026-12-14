import assert from 'node:assert/strict';
import {expect,type Page} from '@playwright/test';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

export async function exerciseSceneRent(page:Page,out:string,width:number,fit:()=>Promise<void>,account:Record<string,unknown>){
 const dir=join(out,'..','scene-statement');
 await mkdir(dir,{recursive:true});
 const identity={ownerId:'owner',vehicleId:'car',vin:'TEST0000000000001',agreementVersionId:'v1',partnerRateBps:7800};
 const orderId='ND-SCENE-1101',driveHash='8'.repeat(64);
 const base='/api/admin/partner-settlements';
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const region=page.getByRole('region',{name:'场景补差试算'});
 const assignmentId='LEG-S',id='c04-scene';
 const initial={billId:'BILL-S',kind:'SCENE',quoteId:'Q-S',quoteHash:'b'.repeat(64),sourceHash:'1'.repeat(64),
  days:3,chargedDays:3,dailyUpgradeFen:200000,grossFen:755000,serviceFen:80000,transportFen:75000,adjustedTransportFen:75000,
  totalReductionFen:0,upgradeFen:600000,reductionFen:0,basisFen:600000,partnerFen:468000,platformFen:132000};
 const early={...initial,days:7,grossFen:1555000,upgradeFen:1400000,reductionFen:800000,adjustedTransportFen:50000,totalReductionFen:825000};
 const extension={...initial,billId:'BILL-E',kind:'EXTENSION',quoteId:'Q-E',quoteHash:'c'.repeat(64),sourceHash:'2'.repeat(64),days:2,
  chargedDays:2,grossFen:400000,upgradeFen:400000,serviceFen:0,transportFen:0,adjustedTransportFen:0,basisFen:400000,partnerFen:312000,platformFen:88000};
 const clock=(day:number)=>'2026-11-'+String(day).padStart(2,'0')+'T02:00:00Z';
 let requests=0,extended=false,status='DRAFT',posting:any;
 await page.route('**/admin/partners/owner/scene-rent?*',async route=>{
  assert.equal(route.request().method(),'GET');
  const lines=extended?[{...initial,posting:{state:'CLAIMED'}},{...extension,posting}]:[{...early,posting}];
  await route.fulfill({json:{...identity,assignmentId,driveHash,orderId,result:{state:'READY',lines}}});
 });
 await page.route('**/admin/partner-settlements**',async route=>{
  const r=route.request(),path=new URL(r.url()).pathname.slice(base.length);
  const line=extended?extension:early;
  const header={id,ownerId:'owner',periodStart:'2026-11-01',periodEnd:'2026-12-01',status,createdBy:'maker',
   createdAt:'2026-12-09T01:00:00Z',accountSnapshot:account,revision:status==='DRAFT'?0:1,payableAmount:line.partnerFen,
   explanation:'2026-11 主驾场景补差分成 · 1 项'};
  if(path==='/owners/owner/scene-rent'){
   requests++;
   const {idempotencyKey,...body}=r.postDataJSON();assert.ok(idempotencyKey);
   assert.deepEqual(body,{accountVersionId:'verified',revision:0,items:[{quoteId:line.quoteId,sourceHash:line.sourceHash,vehicleId:'car',agreementVersionId:'v1',assignmentId}]});
   return route.fulfill({json:header});
  }
  if(path==='')return route.fulfill({json:[header]});
  if(path==='/'+id+'/submit'){status='SUBMITTED';return route.fulfill({json:header});}
  if(path!=='/'+id)return route.fallback();
  const preview={orderId,scene:line,postedMonth:'2026-11',archiveId:'ARCHIVE-SCENE',
   actual:{from:clock(3),to:clock(extended?8:5)},scheduled:{from:clock(extended?6:3),to:clock(extended?8:10)},
   decision:extended?null:{settlementId:'REDUCTION-01',confirmedAt:clock(6)},
   obligations:extended?[]:[{id:'REFUND-S',amountFen:825000,confirmedAt:clock(6)}],
   agreement:{...identity,number:'C03-101',version:1,plateNumber:'沪·示例01',statementDay:5,
    startsAt:'2026-10-01T01:00:00Z',endsAt:'2027-10-01T01:00:00Z',paymentTerms:'双方确认后 7 个工作日内付款',taxBasis:'含税',
    invoiceTerms:'按约开票',signedSha256:'f'.repeat(64)},
   payments:[{id:'PAY-01',paymentId:'PAY-01',sourceHash:'1'.repeat(64),kind:'CASH',amountFen:line.grossFen,
    occurredAt:extended?clock(4):clock(2)}],
   handover:{assignmentId,deliveryId:'OUT-01',returnId:'RETURN-01',receiptId:'REF-01',archiveIds:['ARCHIVE-01'],digest:driveHash}};
  const detail={...header,payments:[],feedback:[],c04:{status,statementHash:'e'.repeat(64)},
   lines:[{id:'line',category:'REVENUE',sourceType:'C03_SCENE',payableAmount:line.partnerFen,sourceShareAmount:line.basisFen,evidenceFileIds:[],
    sourceSnapshot:{preview,evidence:[],parties:{ownerName:'合成合作商',platformName:'合成平台',contractNumber:'C01-101'}}}]};
  return route.fulfill({json:detail});
 });
 for(const e of [false,true]){
  extended=e;status='DRAFT';
  const button=e?'编制延期补差分成单':'编制场景补差分成单',tag=e?'extension':'early';
  const refresh=()=>click('试算场景补差');
  await page.goto('http://localhost/?rent=scene'+(e?'&extend=1':''));
  posting={state:'OPEN',month:'2026-11'};await refresh();await expect(region).toContainText('收款月尚未结束');
  await expect(region.getByRole('button',{name:button})).toHaveCount(0);
  posting={state:'CLAIMED'};await refresh();await expect(region.getByRole('button',{name:button})).toHaveCount(0);
  posting={state:'ELIGIBLE',month:'2026-11'};
  await refresh();await click(button);
  await page.getByLabel('已复核收款账户',{exact:true}).selectOption('verified');
  await fit();await region.screenshot({path:join(dir,tag+'-draft-'+width+'.png')});
  await click('生成分成草稿');await page.getByRole('link',{name:'打开分成草稿'}).click();
  const sheet=page.locator('.c04-statement');
  await expect(sheet).toContainText(e?'签约延期补差':'原预约补差');
  await expect(sheet).not.toContainText('固定保底');
  for(const t of (e?['3,120.00','4,000.00','2 天']:['4,680.00','6,000.00','8,000.00','250.00','7 天','3 天']))await expect(sheet).toContainText(t);
  await click('提交结算复核');await click('提交待对账');
  await expect(sheet).toContainText('待双方确认');await fit();
  await sheet.screenshot({path:join(dir,tag+'-sheet-'+width+'.png')});
  await sheet.getByText('核对原签、交接与收款').click();await fit();
  const paper=page.locator('.c04-paper');
  for(const v of ['ARCHIVE-SCENE','PAY-01','C03-101',...(e?['Q-E']:['Q-S','REFUND-S','REDUCTION-01'])]){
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
}
