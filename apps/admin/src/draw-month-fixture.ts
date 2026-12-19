import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {expect,type Page,type Locator} from '@playwright/test';

export async function checkDrawMonth(page:Page,view:Locator,out:string,width:number,fit:()=>Promise<void>,designated:boolean){
 const dir=join(out,'..','draw-month');
 await mkdir(dir,{recursive:true});
 const h=3600000,day=24*h;
 const at=(s:string)=>'2026-'+s+':00+08:00';
 const orderId=designated?'ORDER-02-20261117-TEST-LONG-REFERENCE-7788':'ORDER-03';
 const identity={ownerId:'owner',agreementVersionId:'version-id',vehicleId:'v2',partnerRateBps:7825};
 const focus={...identity,orderId,assignmentId:designated?'DRIVE-02':'DRIVE-03',vin:'TEST0000000000002'};
 const charge={rule:'R4_DRAW_CALENDAR',grossFen:3100000,cashFen:3100000,depositFen:0,state:'READY'};
 const m1={...charge,month:1,billId:'BILL-R4-0001',billSequence:1,billingMs:30*day,usedMs:30*day,coveredMs:30*day,
  from:at('06-01T09:00'),to:at('07-01T09:00'),sourceHash:'a'.repeat(64)};
 const m2={...charge,month:2,billId:'BILL-R4-0002',billSequence:2,billingMs:31*day,usedMs:31*day,coveredMs:31*day,
  from:at('07-01T09:00'),to:at('08-01T09:00'),sourceHash:'b'.repeat(64)};
 const line={...identity,assignmentId:focus.assignmentId,digest:(designated?'2':'3').repeat(64),source:designated?'DESIGNATED':'DRAW',mode:'REVENUE_SHARE'};
 const a={...m1,basisFen:3100000,partnerFen:2425750,vehicleMs:30*day,lines:[{...line,from:m1.from,to:m1.to,
   basisFen:3100000,partnerFen:2425750,platformFen:674250,durationMs:30*day}]};
 const b={...m2,basisFen:8333,partnerFen:6521,vehicleMs:2*h,lines:[{...line,from:m2.from,to:at('07-01T11:00'),
   basisFen:8333,partnerFen:6521,platformFen:1812,durationMs:2*h}]};
 const c={...m2,from:at('10-23T12:30'),to:at('11-23T12:30'),basisFen:300000,partnerFen:234750,vehicleMs:3*day,
  lines:[{...line,from:at('11-17T12:30'),to:at('11-20T12:30'),basisFen:300000,partnerFen:234750,platformFen:65250,durationMs:3*day}]};
 const pending={...b,state:'INCOMPLETE',usedMs:3*h,coveredMs:2*h,basisFen:0,partnerFen:0,vehicleMs:0,lines:[]};
 const fixtures=designated?[[c],[{...c,rule:undefined}],[{...c,billingMs:30*day}],[{...c,lines:[{...c.lines[0],source:'MAIN'}]}]]:
  [[a,b],[a,pending],[a,{...b,from:at('07-01T10:00'),to:at('08-01T10:00')}],[a,{...b,lines:[{...b.lines[0],to:at('07-01T12:00'),from:at('07-01T10:00')}]}]];
 let n=0;
 const path='**/admin/partners/owner/service-rent?*';
 await page.route(path,async route=>{
  assert.equal(route.request().method(),'GET');
  const p=new URL(route.request().url()).searchParams;
  assert.deepEqual(Object.fromEntries(p),{assignmentId:focus.assignmentId,vehicleId:'v2',agreementVersionId:'version-id'});
  await route.fulfill({json:{...focus,months:fixtures[n++]}});
 });
 const region=view.locator('details.rent-trip').nth(designated?1:0).getByRole('region',{name:'月租归集试算'});
 const load=()=>region.getByRole('button').click();
 await load();
 await expect(region).toContainText('原签服务月');
 await expect(region).toContainText('31 天');
 await expect(region).toContainText('轮换');
 await expect(region).not.toContainText('暂停期间');
 for(const value of designated?['¥2,347.50','¥3,000.00','2026-10-23','2026-11-23']:['¥24,257.50','¥83.33','¥65.21','30 天 22 小时','2026-07-01 09:00']){
  await expect(region).toContainText(value);
 }
 const shot=async(name:string)=>{await fit();await region.screenshot({path:join(dir,name+'-'+width+'.png')});};
 await shot(designated?'designated':'calendar');
 if(!designated){
  await load();await expect(region).toContainText('原签服务月尚未结束');
  await expect(region).toContainText('2 小时 / 31 天');
  await expect(region).not.toContainText('¥65.21');
  await shot('pending');
 }
 const left=fixtures.length-n;
 for(let i=0;i<left;i++){
  await load();await expect(region.getByRole('alert')).toContainText('归集');
  await expect(region).not.toContainText('¥');
 }
 assert.equal(n,4);
 await page.unroute(path);
 // The same screen also serves an R5 subscription after a real handback.
 const flex={rule:'R5_DRAW_30D',gapMs:0,billingMs:30*day};
 const full={...a,...flex,billId:'BILL-R5-0001'};
 const partial={...pending,...flex,billId:'BILL-R5-0002',usedMs:2*h,to:at('07-01T11:00')};
 const resumed={...c,...flex,billId:'BILL-R5-0002',gapMs:15*day,usedMs:30*day,coveredMs:30*day,
  from:at('10-06T12:30'),to:at('11-20T12:30'),basisFen:310000,partnerFen:242575,
  lines:[{...c.lines[0],basisFen:310000,partnerFen:242575,platformFen:67425}]};
 const monthly=designated?[[resumed],[{...resumed,gapMs:0}],[{...resumed,lines:[{...resumed.lines[0],vehicleId:'v3'}]}],
  [{...resumed,usedMs:29*day}],[{...resumed,depositFen:1,cashFen:3099999}]]:
  [[full,partial],[full,b],[full,{...partial,gapMs:-1}],[{...full,billingMs:31*day,from:at('05-31T09:00')}]];
 let j=0;
 await page.route(path,route=>route.fulfill({json:{...focus,months:monthly[j++]}}));
 await load();await expect(region).toContainText('累计用车 30 天');
 await expect(region).not.toContainText('保证金核销');
 await expect(region).not.toContainText('原签服务月');
 if(designated){
  for(const s of ['¥2,425.75','¥3,100.00','2026-10-06','2026-11-20','交还至再交付间隔 15 天不计时'])await expect(region).toContainText(s);
  await shot('draw-flex');
 }else{
  await expect(region).toContainText('已用 2 小时');
  await expect(region).toContainText('未满 30 天');
  await expect(region).toContainText('¥24,257.50');
  await shot('draw-partial');
 }
 for(let k=1;k<monthly.length;k++){
  await load();await expect(region.getByRole('alert')).toContainText('归集');
  await expect(region).not.toContainText('¥');
 }
 assert.equal(j,monthly.length);
 await page.unroute(path);
}
