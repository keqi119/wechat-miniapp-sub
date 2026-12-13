import test from 'node:test';
import {checkPerformance} from './rent-performance-fixture.ts';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {build} from 'vite';
import {chromium,expect,type Browser} from '@playwright/test';

test('逐车协议录入、C02 试算、待核、归属校验和窄屏展示，无外部请求',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import {LuxuryCooperationEditor,LuxuryTermsSummary} from '/src/partner-luxury-terms';
 import '/src/style.css';import '/src/ninda-brand.css';import '/src/domain-ui.css';
 api.setSession({user:{id:'operator',username:'synthetic',role:'OPERATIONS',permissions:['partners.write']},csrfToken:'demo'});
 const owner={id:'owner',subjectType:'ENTERPRISE',allowedActions:{electronicCooperation:true,saveAgreement:true},vehicleAssignments:[{vehicleId:'v2',ownerName:'演示合作商',agreementId:'previous',agreementTitle:'原合作约定',revision:4,active:true}]};
 function App(){
  const [source,update]=React.useState(null);
  const activate=()=>{const [first,...others]=source.electronicTerms.luxury.vehicles;
   update({...source,status:'ACTIVE',id:'version-id',ownerId:'owner',electronicTerms:{...source.electronicTerms,luxury:{...source.electronicTerms.luxury,
    vehicles:[{...first,partialDay:'ELAPSED_TIME',monthlyAmountFen:3000000,startsAt:'2026-10-20T09:00:00+08:00'},...others.map(o=>({...o,startsAt:'2026-09-01T00:00:00+08:00'}))]}}});};
  return source?React.createElement(React.Fragment,null,React.createElement(LuxuryTermsSummary,{source}),React.createElement('button',{onClick:activate},'模拟双方生效')):React.createElement(LuxuryCooperationEditor,{owner,initiallyOpen:true,after:async()=>{},onResult:update});
 }
 createRoot(document.getElementById('root')).render(React.createElement(App));`;
 const result=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'luxury-terms-fixture',resolveId:id=>id==='virtual:test'?id:undefined,load:id=>id==='virtual:test'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:test'}}});
 const output=(Array.isArray(result)?result[0]:result) as any,assets=new Map<string,any>(output.output.map((item:any)=>['/'+item.fileName,item]));
 const script=output.output.find((item:any)=>item.isEntry).fileName;
 const styles=output.output.filter((item:any)=>item.fileName.endsWith('.css')).map((item:any)=>'<link rel="stylesheet" href="/'+item.fileName+'">').join('');
 const html='<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1">'+styles+'</head><body style="display:block;padding:12px;background:#f3f6fa;overflow:auto;height:auto"><div id="root" style="background:white;padding:18px;max-width:1180px;margin:auto;overflow:visible;height:auto"></div><script type="module" src="/'+script+'"></script></body></html>';
 const out=join(root,'.artifacts','luxury-terms');await mkdir(out,{recursive:true});
 let browser:Browser|undefined;
 try{
  try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
  for(const width of [1440,768,390]){
   const page=await browser.newPage({viewport:{width,height:980}}),writes:any[]=[],previews:any[]=[],unexpected:string[]=[],errors:string[]=[];
   page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(4500);
   const cars=[{id:'v1',plateNumber:'沪·示例01',vin:'TEST0000000000001',brand:'法拉利',model:'Portofino',year:2018},
    {id:'v2',plateNumber:'沪·示例02',vin:'TEST0000000000002',brand:'兰博基尼',model:'Urus',year:2018}];
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin==='http://localhost'){
     if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
     const asset=assets.get(url.pathname);
     if(asset)return route.fulfill({body:asset.code||asset.source,contentType:asset.fileName.endsWith('css')?'text/css':'text/javascript'});
     if(url.pathname==='/api/admin/partners/owner/fixed-rent/preview'&&request.method()==='POST'){
      const body=request.postDataJSON();previews.push(body);
      const review=body.events[0]?.kind==='REVIEW',day=86400000;
      const slices=Array.from({length:30},(_,i)=>{
       const out=i>=5&&i<9,ts=Date.UTC(2026,10,1+i)-8*3600000;
       return {day:new Date(ts+8*3600000).toISOString().slice(0,10),startsAt:new Date(ts).toISOString(),endsAt:new Date(ts+day).toISOString(),
        durationMs:day,state:out?review?'REVIEW':'SUSPENDED':'PAYABLE',reason:out?review?'REVIEW':'SUPPLIER':'AVAILABLE',sourceIds:out?['ND-R-14']:[],deploymentId:'ND-IN-01'};
      });
      return route.fulfill({json:{mode:'PREVIEW',digest:'a'.repeat(64),agreement:{ownerId:'owner',vehicleId:previews.length>2?'v2':'v1',agreementVersionId:'version-id',
       startsAt:'2026-10-20T01:00:00Z',endsAt:'2027-11-30T10:00:00Z',vin:cars[0].vin,plateNumber:cars[0].plateNumber},
       calculation:{ruleVersion:'C02_BEIJING_TIME_V1',month:'2026-11',completeMonth:true,monthlyAmountFen:3000000,daysInMonth:30,coveredMs:30*day,
        payableMs:26*day,suspendedMs:review?0:4*day,reviewMs:review?4*day:0,reviewCeilingFen:review?400000:0,
        payableFen:2600000,vacantMs:0,through:'2026-11-30T16:00:00.000Z',slices}}});
     }
     if(url.pathname==='/api/admin/vehicles')return route.fulfill({json:{total:2,items:[cars[Number(url.searchParams.get('page'))-1]]}});
     if(url.pathname==='/api/admin/files'&&request.method()==='POST')return route.fulfill({json:{id:'paper',name:'示例合并原件.pdf',mimeType:'application/pdf'}});
     if(url.pathname==='/api/admin/partners/owner/agreements'&&request.method()==='POST'){
      const body=request.postDataJSON();writes.push(body);
      return route.fulfill({json:{...body,electronicTerms:{sourceFiles:[{fileId:'paper',name:'示例合并原件.pdf'}],luxury:{...body.luxuryTerms,frameworkNumber:body.referenceNumber,
       vehicles:body.luxuryTerms.vehicles.map((v:any)=>({...v,...cars.find(c=>c.id===v.vehicleId)}))}}}});
     }
    }
    unexpected.push(url.pathname);return route.abort();
   });
   await page.goto('http://localhost/');
   const input=(name:string)=>page.locator('.lux-field').filter({has:page.getByText(name,{exact:true})}).locator('input,select');
   const fill=(name:string,text:string)=>input(name).fill(text);
   const choose=(name:string,value:string)=>input(name).selectOption(value);
   const click=(name:RegExp)=>page.getByRole('button',{name}).click();
   const fit=async()=>{
    const extra=await page.evaluate(()=>[document.documentElement.scrollWidth-innerWidth,
     ...Array.from(document.querySelectorAll('.lux-terms,.lux-vehicle,.lux-field,.lux-terms-read,.lux-terms-read-body,.fixed-preview,.fixed-grid,.fixed-output,.fixed-calendar')).map(el=>el.scrollWidth-el.clientWidth)]);
    assert.ok(Math.max(...extra)<=2,'溢出 '+width+' '+extra);
   };
   await fill('C01 编号','ND-2026-01');await fill('合同版本','R4');
   await fill('合作起日','2026-12-01');await fill('合作止日（含当日）','2027-11-30');
   await page.getByLabel('协议原件',{exact:true}).setInputFiles({name:'示例合并原件.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF- synthetic')});
   await choose('C01 对应原件','paper');
   for(const [i,car] of cars.entries()){
    await page.getByRole('checkbox',{name:new RegExp(car.vin)}).check();
    await click(i?/C03.*收入分成/:/C02.*保底租金/);
    await fill('约定编号',i?'ND-03-B':'ND-02-A');await fill('约定版本','1.0');await choose('对应原件','paper');
    await fill('起始时刻','2026-12-08T09:15:25');await fill('截止时刻','2027-11-30T18:00');
    await fill('对账日（每月）','6');await fill('付款期限','按附件约定');await fill('开票条件','按合同开具发票');await fill('价税口径','含税');
    if(i){
     await fill('合作商分成比例（%）','78.25');await choose('部分到账','SOURCE_LINE');await choose('分配尾差','LARGEST_REMAINDER');
     await choose('主驾场景补差','AS_SIGNED');await choose('超里程费','EXCLUDE');await page.getByRole('checkbox',{name:/确认替换/}).check();
    }else{
     await fill('保底月额（元）','30000.01');await fill('维修与停供处理','按附件约定');await choose('不足整日','AS_SIGNED');
    }
    await fit();
   }
   await page.screenshot({path:join(out,'terms-'+width+'.png'),fullPage:true});
   await click(/1\. 沪·示例01/);await expect(input('保底月额（元）')).toHaveValue('30000.01');
   await click(/保存逐车协议草稿/);await expect(page.getByText('保底 1 辆 · 分成 1 辆',{exact:true})).toBeVisible();
   assert.equal(writes.length,1);const body=writes[0];assert.equal(body.revision,0);assert.ok(body.idempotencyKey);
   assert.deepEqual(body.replacements,[{vehicleId:'v2',revision:4,agreementId:'previous'}]);
   assert.equal(body.luxuryTerms.vehicles[0].startsAt,'2026-12-08T09:15:25+08:00');
   assert.equal(body.luxuryTerms.vehicles[0].monthlyAmountFen,3000001);assert.equal(body.luxuryTerms.vehicles[1].partnerRateBps,7825);
   for(const summary of await page.locator('summary').all())await summary.click();
   await fit();await expect(page.getByText(/固定保底 ¥30,000.01/)).toBeVisible();await expect(page.getByText(/合作商 78.25%/)).toBeVisible();
   await page.screenshot({path:join(out,'read-'+width+'.png'),fullPage:true});
   await expect(page.getByRole('button',{name:'试算保底租金'})).toHaveCount(0);
   await expect(page.getByRole('button',{name:'核对履约'})).toHaveCount(0);
   await click(/^模拟双方生效$/);
   await expect(page.getByRole('button',{name:'试算保底租金'})).toHaveCount(1);
   await click(/^试算保底租金$/);
   const form=page.getByRole('region',{name:'固定保底试算'});
   const field=(name:string)=>form.getByLabel(name,{exact:true});
   await field('对账月份').fill('2026-11');
   await click(/^查看试算结果$/);await expect(form.getByRole('alert')).toContainText('投放');
   assert.equal(previews.length,0);
   await field('投放交接编号').fill('ND-IN-01');
   await field('实际投放时刻').fill('2026-10-23T11:00');
   await click(/^添加停供或空置$/);
   await expect(form.getByRole('combobox',{name:'处理方式'})).toBeVisible();
   await field('处理方式').selectOption('SUPPLIER');
   await field('记录编号').fill('ND-R-14');await field('开始时刻').fill('2026-11-06T00:00');
   await field('恢复时刻').fill('2026-11-10T00:00');
   await field('事由').fill('供方维修');await field('事实凭证').fill('WX-061');await field('通知到达凭证').fill('TZ-060');
   await field('恢复凭证').fill('HF-071');
   await click(/^查看试算结果$/);await expect(form.getByRole('alert')).toContainText('责任');
   assert.equal(previews.length,0);
   await field('责任认定依据').fill('RD-061');
   await click(/^查看试算结果$/);
   await expect(form.getByText('¥26,000.00',{exact:true})).toBeVisible();
   assert.equal(previews.length,1);
   const first=previews[0];assert.deepEqual(Object.keys(first).sort(),['agreementVersionId','deployments','events','month','vehicleId']);
   assert.equal(first.agreementVersionId,'version-id');assert.equal(first.vehicleId,'v1');
   assert.equal(first.deployments[0].startsAt,'2026-10-23T11:00:00+08:00');
   assert.equal(first.events[0].endsAt,'2026-11-10T00:00:00+08:00');
   await expect(form.getByText('26 天',{exact:true})).toBeVisible();
   await expect(form.getByText('4 天',{exact:true})).toBeVisible();
   await fit();
   await form.screenshot({path:join(out,'fixed-'+width+'.png')});
   await form.locator('summary').getByText(/逐日明细/).click();await expect(form.getByText('11 月 06 日',{exact:true})).toBeVisible();
   await fit();
   await form.getByText('11 月 06 日',{exact:true}).evaluate(el=>el.parentElement!.scrollIntoView({block:'start',behavior:'instant'}));
   await expect(form.getByText('11 月 06 日',{exact:true})).toBeInViewport();
   await form.screenshot({path:join(out,'days-'+width+'.png')});
   await field('处理方式').selectOption('REVIEW');
   await expect(form.getByText('¥26,000.00',{exact:true})).toHaveCount(0);
   await expect(field('责任认定依据')).toHaveCount(0);
   await click(/^查看试算结果$/);
   await expect(form.getByText(/4 天待核/)).toBeVisible();
   assert.equal(previews[1].events[0].decisionRef,undefined);
   await fit();await form.screenshot({path:join(out,'review-'+width+'.png')});
   await click(/^移除记录 1$/);await expect(form.getByText(/4 天待核/)).toHaveCount(0);
   await click(/^添加投放记录$/);await expect(field('投放交接编号')).toHaveCount(2);
   await click(/^移除投放 2$/);await expect(field('投放交接编号')).toHaveCount(1);
   await click(/^查看试算结果$/);
   await expect(form.getByRole('alert')).toContainText('归属');
   await expect(form.getByText('¥26,000.00',{exact:true})).toHaveCount(0);
   await fit();
   await checkPerformance(page,out,width,fit);
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser?.close();}
});
