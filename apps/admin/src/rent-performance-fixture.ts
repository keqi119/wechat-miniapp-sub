import assert from 'node:assert/strict';
import {join} from 'node:path';
import {checkSceneRent} from './scene-rent-fixture.ts';
import {checkAdditionalRent} from './additional-rent-fixture.ts';
import {checkServiceRent} from './service-rent-fixture.ts';
import {mkdir} from 'node:fs/promises';
import {expect,type Page} from '@playwright/test';

export async function checkPerformance(page:Page,out:string,width:number,fit:()=>Promise<void>){
 const dir=join(out,'..','rent-performance');
 await mkdir(dir,{recursive:true});
 const requests:string[]=[];
 const drive=(n:number,source:string,deliveredAt:string,returnedAt:string,from:string,to:string)=>({
  source,deliveredAt,returnedAt,from,to,orderId:'ORDER-0'+n+(n===2?'-20261117-TEST-LONG-REFERENCE-7788':''),assignmentId:'DRIVE-0'+n,deliveryId:'OUT-0'+n,returnId:'BACK-0'+n,
  receiptId:'IN-0'+n,digest:String(n).repeat(64),durationMs:Date.parse(to)-Date.parse(from),
 });
 const t=(day:string)=>'2026-'+day+':00+08:00';
 const a=drive(1,'MAIN',t('10-28T09:30'),t('11-08T12:30'),t('11-01T00:00'),t('11-08T12:30'));
 const b=drive(2,'DESIGNATED',t('11-17T12:30'),t('11-20T12:30'),t('11-17T12:30'),t('11-20T12:30'));
 const c=drive(3,'DRAW',t('06-01T09:00'),t('07-01T11:00'),t('07-01T00:00'),t('07-01T11:00'));
 const d=drive(4,'SCENE',t('06-01T12:30'),t('06-06T12:30'),t('06-01T12:30'),t('06-06T12:30'));
 const entries=[{...a,canReviewBase:true},{...b,canReviewBase:true,canReviewAdditional:true}];
 await page.route('**/admin/partners/owner/rent-performance?*',async route=>{
  const req=route.request(),p=new URL(req.url()).searchParams;
  assert.equal(req.method(),'GET');
  assert.equal(p.get('vehicleId'),'v2');assert.equal(p.get('agreementVersionId'),'version-id');
  const month=p.get('month')!;requests.push(month);
  const none=month==='2026-10';
  return route.fulfill({json:{ownerId:month==='2026-09'?'other':'owner',vehicleId:'v2',agreementVersionId:'version-id',
   vin:'TEST0000000000002',plateNumber:'沪·示例02',month,number:'ND-03-B',version:'1.0',
   confirmedMs:month==='2026-06'?d.durationMs:month==='2026-07'?c.durationMs:none?0:a.durationMs+b.durationMs,entries:month==='2026-06'?[{...d,canReviewScene:true}]:month==='2026-07'?[{...c,canReviewBase:true,canReviewAdditional:true}]:none?[]:month==='2026-08'?[a,{...b,receiptId:a.receiptId}]:entries,asOf:t('12-13T15:00'),
   pendingCount:none?0:3,open:none?0:1,conflicts:none?0:1}});
 });
 const button=page.getByRole('button',{name:'核对履约',exact:true});
 await expect(button).toHaveCount(1);await button.click();
 const view=page.getByRole('region',{name:'实车履约核对'});
 const input=view.getByLabel('履约月份',{exact:true});
 const query=async(month:string)=>{await input.fill(month);await view.getByRole('button',{name:'查询交接'}).click();};
 await query('2026-11');await expect(view).toContainText('10 天 12 小时 30 分');
 await expect(view).toContainText('主驾');await expect(view).toContainText('付费指定');
 await expect(view).toContainText('未归还 1');await expect(view).toContainText('时段冲突 1');await expect(view).toContainText('凭证待核 1');
 await view.locator('summary').first().click();
 await expect(view.getByText('IN-01',{exact:true})).toBeVisible();
 await expect(view).toContainText('2026-10-28 09:30');
 await expect(view).toContainText('2026-11-01 00:00');
 await fit();await view.screenshot({path:join(dir,'records-'+width+'.png')});
 await checkServiceRent(page,view,out,width,fit);
 await checkAdditionalRent(page,view,out,width,fit,query);
 await checkSceneRent(page,view,out,width,fit,query);
 await input.fill('2026-10');await expect(view).not.toContainText('IN-01');
 await query('2026-10');await expect(view).toContainText('该月没有实车交接记录');
 await fit();await view.screenshot({path:join(dir,'none-'+width+'.png')});
 await query('2026-08');await expect(view.getByRole('alert')).toContainText('合计');
 await expect(view).not.toContainText('ORDER-01');
 await query('2026-09');await expect(view.getByRole('alert')).toContainText('归属');
 await expect(view).not.toContainText('ORDER-01');
 await query('2026-11');await expect(view).toContainText('ORDER-01');
 await page.evaluate(()=>window.dispatchEvent(new Event('admin-session-change')));
 await expect(view).toHaveCount(0);
 assert.deepEqual(requests,['2026-11','2026-07','2026-06','2026-10','2026-08','2026-09','2026-11']);
}
