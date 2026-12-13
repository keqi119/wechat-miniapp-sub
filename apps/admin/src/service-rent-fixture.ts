import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {expect,type Page,type Locator} from '@playwright/test';
import assert from 'node:assert/strict';

export async function checkServiceRent(page:Page,root:Locator,out:string,width:number,fit:()=>Promise<void>){
 const dir=join(out,'..','service-rent');
 await mkdir(dir,{recursive:true});
 const day=86400000;
 const when=(s:string)=>'2026-'+s+':00+08:00';
 const identity={ownerId:'owner',assignmentId:'DRIVE-01',agreementVersionId:'version-id',vehicleId:'v2',
  vin:'TEST0000000000002',orderId:'ORDER-01',partnerRateBps:7825};
 const common={ownerId:identity.ownerId,agreementVersionId:identity.agreementVersionId,vehicleId:identity.vehicleId,
  mode:'REVENUE_SHARE',partnerRateBps:7825};
 const lines=[{...common,assignmentId:'DRIVE-01',source:'MAIN',from:when('10-28T09:30'),to:when('11-08T12:30'),
   durationMs:11.125*day,digest:'1'.repeat(64),basisFen:1372046,partnerFen:1073626,platformFen:298420},
  {...common,assignmentId:'DRIVE-03',source:'MAIN',from:when('12-01T12:30'),to:when('12-10T09:30'),
   durationMs:8.875*day,digest:'3'.repeat(64),basisFen:1094554,partnerFen:856489,platformFen:238065}];
 const ready={month:1,state:'READY',billId:'BILL-001',billSequence:1,grossFen:3699900,cashFen:3699900,depositFen:0,
  usedMs:30*day,coveredMs:30*day,lines,sourceHash:'e'.repeat(64),basisFen:2466600,partnerFen:1930115,vehicleMs:20*day};
 let request=0;
 await page.route('**/admin/partners/owner/service-rent?*',async route=>{
  const p=new URL(route.request().url()).searchParams;
  assert.deepEqual(Object.fromEntries(p),{vehicleId:'v2',agreementVersionId:'version-id',assignmentId:'DRIVE-01'});
  assert.equal(route.request().method(),'GET');
  request++;
  const item=request===1?ready:request===2?{...ready,state:'HANDOVER',lines:[],coveredMs:11.125*day,
   basisFen:0,partnerFen:0,vehicleMs:0}:request===3?{...ready,partnerFen:1}:
   {...ready,lines:[{...lines[0],ownerId:'else'},lines[1]]};
  return route.fulfill({json:{...identity,months:[item]}});
 });
 const region=root.getByRole('region',{name:'月租归集试算'}).first(),query=region.getByRole('button',{name:'试算服务月租金'});
 await expect(query).toHaveCount(1);
 const refresh=async()=>{await query.click();};
 await refresh();
 await expect(region).toContainText('¥19,301.15');
 await expect(region).toContainText('20 天');
 await expect(region).toContainText('¥24,666.00');
 await expect(region).toContainText('¥36,999.00');
 await expect(region).toContainText('其余 10 天的租金 ¥12,333.00');
 await expect(region).toContainText('78.25%');
 await expect(region).toContainText('2026-12-10');
 await fit();await region.screenshot({path:join(dir,'ready-'+width+'.png')});
 await refresh();await expect(region).toContainText('尚有未核实的交接');
 await expect(region).not.toContainText('¥19,301.15');
 await fit();await region.screenshot({path:join(dir,'pending-'+width+'.png')});
 for(let i=0;i<2;i++){
  await refresh();await expect(region.getByRole('alert')).toContainText('归集');
  await expect(region).not.toContainText('¥24,666.00');
 }
 assert.equal(request,4);
}
