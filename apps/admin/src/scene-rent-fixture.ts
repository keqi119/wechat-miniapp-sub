import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {expect,type Page,type Locator} from '@playwright/test';

export async function checkSceneRent(page:Page,view:Locator,out:string,width:number,fit:()=>Promise<void>,query:(m:string)=>Promise<void>){
 const dir=join(out,'..','scene-rent-1416');
 await mkdir(dir,{recursive:true});
 const identity={ownerId:'owner',agreementVersionId:'version-id',vehicleId:'v2',vin:'TEST0000000000002',partnerRateBps:7825,
  orderId:'ORDER-04',assignmentId:'DRIVE-04',driveHash:'4'.repeat(64)};
 const initial={kind:'SCENE',billId:'BILL-20260601-0001',quoteId:'SCENE-01',days:3,chargedDays:3,dailyUpgradeFen:80003,
  upgradeFen:240009,grossFen:395009,serviceFen:80000,transportFen:75000,adjustedTransportFen:75000,
  basisFen:240009,partnerFen:187807,platformFen:52202,reductionFen:0,totalReductionFen:0,sourceHash:'a'.repeat(64),
  quoteHash:'c'.repeat(64),posting:{state:'ELIGIBLE',month:'2026-05'}};
 const extended={...initial,kind:'EXTENSION',billId:'BILL-20260603-0002',quoteId:'SCENE-02',days:2,chargedDays:2,dailyUpgradeFen:80003,
  upgradeFen:160006,grossFen:160006,serviceFen:0,transportFen:0,adjustedTransportFen:0,sourceHash:'b'.repeat(64),
  basisFen:160006,partnerFen:125205,platformFen:34801,quoteHash:'d'.repeat(64),posting:{state:'ELIGIBLE',month:'2026-06'}};
 const early={...initial,days:7,chargedDays:5,upgradeFen:560021,grossFen:715021,adjustedTransportFen:50000,reductionFen:160006,totalReductionFen:185006,
  partnerFen:313012,basisFen:400015,platformFen:87003};
 let n=0;
 await page.route('**/admin/partners/owner/scene-rent?*',async route=>{
  const p=new URL(route.request().url()).searchParams;
  assert.equal(route.request().method(),'GET');
  assert.deepEqual(Object.fromEntries(p),{assignmentId:'DRIVE-04',vehicleId:'v2',agreementVersionId:'version-id'});
  const data=[{state:'READY',lines:[initial,extended]},{state:'READY',lines:[early]},
   ...['REVIEW','EXCLUDED','PROVIDER','MANUAL','FUNDS','ZERO'].map(state=>({state})),
   {state:'READY',lines:[{...initial,partnerFen:790000}]},{state:'READY',lines:[initial,initial]},
   {state:'READY',lines:[{...early,totalReductionFen:320012}]},{state:'REVIEW',lines:[initial]},
   {state:'READY',lines:[initial]}];
  await route.fulfill({json:{...identity,result:data[n++],...(n===13?{assignmentId:'stale'}:{})}});
 });
 await expect(view.getByText('试算场景补差')).toHaveCount(0);
 await query('2026-06');
 await expect(view).toContainText('场景换出');
 await view.locator('summary').first().click();
 const region=view.getByRole('region',{name:'场景补差试算'});
 const load=()=>region.getByRole('button',{name:'试算场景补差'}).click();
 const snap=async(k:string)=>{await fit();await region.screenshot({path:join(dir,k+'-'+width+'.png')});};
 await load();
 for(const t of ['原预约','签约延期','¥1,878.07','¥1,252.05','¥800.00','¥750.00','¥2,400.09','¥1,600.06','2026-05','2026-06'])await expect(region).toContainText(t);
 await snap('two');
 await load();
 for(const t of ['7 天','5 天','¥1,600.06','¥250.00','¥4,000.15','¥3,130.12','¥500.00'])await expect(region).toContainText(t);
 await expect(region).not.toContainText('签约延期');await snap('early');
 for(const [key,message] of [['review','待核'],['exclude','约定不参与'],['provider','供方'],['manual','附件'],['funds','收款'],['zero','无补差']]){
  await load();await expect(region).toContainText(message);await expect(region).not.toContainText('¥');
  if(['review','exclude','manual'].includes(key))await snap(key);
 }
 for(let i=0;i<5;i++){
  await load();await expect(region.getByRole('alert')).toContainText('归集');await expect(region).not.toContainText('¥');
 }
 assert.equal(n,13);
}
