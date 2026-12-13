import assert from 'node:assert/strict';
import {checkDrawMonth} from './draw-month-fixture.ts';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {expect,type Page,type Locator} from '@playwright/test';

export async function checkAdditionalRent(page:Page,view:Locator,out:string,width:number,fit:()=>Promise<void>,query:(m:string)=>Promise<void>){
 const dir=join(out,'..','additional-rent');
 await mkdir(dir,{recursive:true});
 const identity={ownerId:'owner',agreementVersionId:'version-id',vehicleId:'v2',vin:'TEST0000000000002',partnerRateBps:7825};
 const designated={billId:'BILL-20261117-0001',cashFen:854300,depositFen:0,receivedFen:699300,serviceFen:80000,transportFen:75000,
  reductionFen:399600,basisFen:299700,partnerReductionFen:312687,partnerFen:234515,platformFen:65185,minutes:null,sourceHash:'e'.repeat(64),
  intervals:[{from:'2026-11-17T12:30:00+08:00',to:'2026-11-20T12:30:00+08:00'}]};
 const retained={billId:'BILL-20260701-0003',cashFen:8325,depositFen:0,receivedFen:8325,serviceFen:0,transportFen:0,
  reductionFen:0,basisFen:8325,partnerReductionFen:0,partnerFen:6514,platformFen:1811,minutes:120,sourceHash:'f'.repeat(64),
  intervals:[{from:'2026-07-01T09:00:00+08:00',to:'2026-07-01T11:00:00+08:00'}]};
 let n=0;
 await page.route('**/admin/partners/owner/additional-rent?*',async route=>{
  const p=new URL(route.request().url()).searchParams;
  const next=++n>4,assignmentId=next?'DRIVE-03':'DRIVE-02';
  assert.equal(route.request().method(),'GET');
  assert.deepEqual(Object.fromEntries(p),{assignmentId,vehicleId:'v2',agreementVersionId:'version-id'});
  const orderId=next?'ORDER-03':'ORDER-02-20261117-TEST-LONG-REFERENCE-7788';
  const result=next?{kind:'RETENTION',state:'READY',line:n===5?retained:{...retained,minutes:121}}:
   n===2?{kind:'DESIGNATION',state:'REVIEW'}:{kind:'DESIGNATION',state:'READY',line:n===3?{...designated,partnerFen:999999}:designated};
  await route.fulfill({json:{...identity,orderId,assignmentId,driveHash:(n===4?'b':next?'3':'2').repeat(64),result}});
 });
 await view.locator('summary').nth(1).click();
 await checkDrawMonth(page,view,out,width,fit,true);
 const region=view.getByRole('region',{name:'附加租金试算'});
 const load=()=>region.getByRole('button').click();
 await load();await expect(region).toContainText('¥2,345.15');
 for(const text of ['¥2,997.00','¥6,993.00','¥3,996.00','¥800.00','¥750.00','¥8,543.00','78.25%'])await expect(region).toContainText(text);
 await fit();await region.screenshot({path:join(dir,'designation-'+width+'.png')});
 await load();await expect(region).toContainText('待核');await expect(region).not.toContainText('¥2,345.15');
 await fit();await region.screenshot({path:join(dir,'review-'+width+'.png')});
 for(let i=0;i<2;i++){
  await load();await expect(region.getByRole('alert')).toContainText('归集');await expect(region).not.toContainText('¥2,997.00');
 }
 await query('2026-07');
 await expect(view).not.toContainText('20261117');
 await view.locator('summary').first().click();
 await checkDrawMonth(page,view,out,width,fit,false);
 await load();await expect(region).toContainText('¥65.14');await expect(region).toContainText('120 分钟');
 await expect(region).toContainText('¥83.25');await expect(region).toContainText('2026-07-01 09:00');
 await expect(region).not.toContainText('¥800.00');
 await fit();await region.screenshot({path:join(dir,'retention-'+width+'.png')});
 await load();await expect(region.getByRole('alert')).toContainText('归集');
 assert.equal(n,6);
}
