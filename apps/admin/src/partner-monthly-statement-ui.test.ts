import test from 'node:test';
import {exerciseSceneRent} from './partner-scene-statement-fixture.ts';
import {exerciseExtraRent} from './partner-extra-statement-fixture.ts';
import {exerciseBaseRent} from './partner-base-statement-fixture.ts';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {build} from 'vite';
import {bankHistory,exerciseTransfer} from './statement-transfer-ui-fixture.ts';
import {chromium,expect,type Browser} from '@playwright/test';

test('保底试算生成独立 C04 草稿，分步确认、退回、复核并核实打印边界',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import {PartnersPage} from '/src/partners';
 import {SceneRent} from '/src/scene-rent';
 import {AdditionalRent} from '/src/additional-rent';
 import {ServiceRent} from '/src/service-rent';
 import {FixedRentPreview} from '/src/partner-fixed-rent';
 import '/src/style.css';import '/src/ninda-brand.css';import '/src/domain-ui.css';import '/src/partner-luxury-terms.css';
 const identity={ownerId:'owner',vehicleId:'car',vin:'TEST0000000000001',agreementVersionId:'v1'};
 const actor=new URLSearchParams(location.search).get('as')||'operator';
 const caps=actor==='reader'?['partner.settlements.read']:['partner.payments.review','partner.settlements.write','partner.settlements.review','partner.settlements.read','partner.accounts.read','partner.payments.read','partner.payments.record'];
 api.setSession({user:{id:actor,username:'synthetic',role:'OPERATIONS',partnerCapabilities:caps,permissions:['partners.write']},csrfToken:'demo'});
 function App(){
  const [hash,set]=React.useState(location.hash);
  React.useEffect(()=>{const on=()=>set(location.hash);window.addEventListener('hashchange',on);return()=>window.removeEventListener('hashchange',on);},[]);
  const tag=new URLSearchParams(location.search).get('rent'),r=tag==='retain';
  if(!hash&&tag==='scene')return React.createElement('div',{className:'lux-terms-read fixed-block'},React.createElement(SceneRent,{identity:{...identity,partnerRateBps:7800},focus:{orderId:'ND-SCENE-1101',assignmentId:'LEG-S',digest:'8'.repeat(64),source:'SCENE',deliveredAt:'2026-11-03T02:00:00Z',returnedAt:location.search.includes('extend')?'2026-11-08T02:00:00Z':'2026-11-05T02:00:00Z'}}));
  if(!hash&&(tag==='assign'||r))return React.createElement('div',{className:'lux-terms-read fixed-block'},React.createElement(AdditionalRent,{identity:{...identity,partnerRateBps:7800},focus:{orderId:'ND-EXTRA-1101',assignmentId:r?'LEG-B':'LEG-A',digest:'8'.repeat(64),source:r?'DRAW':'DESIGNATED',deliveredAt:r?'2026-10-18T02:00:00Z':'2026-11-17T02:00:00Z',returnedAt:r?'2026-11-17T04:00:00Z':'2026-11-20T02:00:00Z'}}));
  if(!hash&&new URLSearchParams(location.search).get('rent')==='base')return React.createElement('div',{className:'lux-terms-read fixed-block'},React.createElement(ServiceRent,{identity:{...identity,partnerRateBps:['tail','final'].some(k=>new URLSearchParams(location.search).has(k))?7600:7800},focus:{orderId:'ND-TEST-1101',assignmentId:'DRIVE-A',digest:'a'.repeat(64),source:new URLSearchParams(location.search).has('tail')?'DRAW':'MAIN',deliveredAt:'2026-11-01T02:00:00Z',returnedAt:'2026-11-11T02:00:00Z'}}));
  return hash.startsWith('#partner-settlements')?React.createElement(PartnersPage,{view:'partner-settlements'}):React.createElement('div',{className:'lux-terms-read'},React.createElement(FixedRentPreview,{identity,monthlyAmountFen:3000000}));
 }
 createRoot(document.getElementById('root')).render(React.createElement(App));`;
 const result=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'luxury-c04-fixture',resolveId:id=>id==='virtual:test'?id:undefined,load:id=>id==='virtual:test'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:test'}}});
 const output=(Array.isArray(result)?result[0]:result) as any,assets=new Map<string,any>(output.output.map((item:any)=>['/'+item.fileName,item]));
 const script=output.output.find((item:any)=>item.isEntry).fileName;
 const styles=output.output.filter((item:any)=>item.fileName.endsWith('.css')).map((item:any)=>'<link rel="stylesheet" href="/'+item.fileName+'">').join('');
 const html='<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1">'+styles+'</head><body style="display:block;padding:12px;background:#f3f6fa;overflow:auto;height:auto"><div id="root" style="background:white;padding:18px;max-width:1180px;margin:auto;overflow:visible;height:auto"></div><script type="module" src="/'+script+'"></script></body></html>';
 const out=join(root,'.artifacts','partner-c04-v145');await mkdir(out,{recursive:true});
 let browser:Browser|undefined;
 try{
  try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
  for(const width of [1440,768,390]){
   const page=await browser.newPage({viewport:{width,height:1920}}),writes:any[]=[],previews:any[]=[],unexpected:string[]=[],errors:string[]=[];
   page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(4500);
   const base='/api/admin/partner-settlements';
   const account={id:'verified',ownerId:'owner',status:'APPROVED',accountNumber:'0000000000001234',accountName:'合成合作商',bankName:'示例银行'};
   const header={id:'c04-demo',ownerId:'owner',periodStart:'2026-11-01',periodEnd:'2026-12-01',status:'DRAFT',createdBy:'maker',
    createdAt:'2026-12-02T01:00:00Z',accountSnapshot:account,revision:0,payableAmount:2500000,explanation:'2026-11 固定保底 · 1 项逐车约定'};
   const bank=bankHistory(header);
   let confirmation:any=null,preview:any,uploads=0;
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin==='http://localhost'){
     if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
     const asset=assets.get(url.pathname);
     if(asset)return route.fulfill({body:asset.code||asset.source,contentType:asset.fileName.endsWith('css')?'text/css':'text/javascript'});
     const get=request.method()==='GET';
     if(url.pathname==='/api/admin/partners/owner/fixed-rent/preview'&&!get){
      const body=request.postDataJSON();previews.push(body);
      const day=86400000;
      const slices=Array.from({length:30},(_,i)=>{
       const out=i>=5&&i<9,review=i===10,ts=Date.UTC(2026,10,1+i)-8*3600000;
       return {day:new Date(ts+8*3600000).toISOString().slice(0,10),startsAt:new Date(ts).toISOString(),endsAt:new Date(ts+day).toISOString(),
        durationMs:day,state:out?'SUSPENDED':review?'REVIEW':'PAYABLE',reason:out?'SUPPLIER':review?'REVIEW':'AVAILABLE',
        sourceIds:out?['WX-01']:review?['WX-02']:[],deploymentId:'ND-IN-01'};
      });
      const {agreementVersionId,vehicleId,...facts}=body;
      preview={mode:'PREVIEW',digest:'a'.repeat(64),agreement:{ownerId:'owner',vehicleId,agreementVersionId,
       startsAt:'2026-10-20T01:00:00Z',endsAt:'2027-11-30T10:00:00Z',vin:'TEST0000000000001',plateNumber:'沪·示例01',number:'C02-021',version:1,
       signedSha256:'f'.repeat(64),statementDay:5,taxBasis:'含税',suspensionTerms:'供方责任停供按约扣减',invoiceTerms:'按约开具发票',paymentTerms:'对账后 7 个工作日内支付'},
       facts,calculation:{ruleVersion:'C02_BEIJING_TIME_V1',month:body.month,completeMonth:body.month==='2026-11',monthlyAmountFen:3000000,daysInMonth:30,
        coveredMs:30*day,payableMs:25*day,suspendedMs:4*day,reviewMs:day,reviewCeilingFen:100000,
        payableFen:2500000,vacantMs:0,through:'2026-11-30T16:00:00.000Z',slices}};
      return route.fulfill({json:preview});
     }
     const path=url.pathname.slice(base.length);
     if(url.pathname.startsWith(base)){
      if(get&&path==='/accounts/owner')return route.fulfill({json:[account,{...account,status:'SUBMITTED',id:'unverified'}]});
      if(get&&path==='/partners')return route.fulfill({json:[{id:'owner',name:'合成合作商',subjectType:'ENTERPRISE'}]});
      if(get&&path==='')return route.fulfill({json:[{...header,...bank.summary()}]});
      if(get&&path==='/c04-demo')return route.fulfill({json:{...header,submittedBy:header.revision?'maker':null,payments:[],feedback:bank.feedback(),
       c04:{...bank.detail(),status:header.revision>=3?'VERIFIED':confirmation?'RECORDED':header.status,statementHash:'d'.repeat(64),confirmation},
       lines:[{id:'line',sourceType:'C02_FIXED',category:'FIXED_RENT',sourceShareAmount:0,payableAmount:2500000,evidenceFileIds:['upload-1'],
        sourceSnapshot:{preview,parties:{ownerName:'合成合作商',platformName:'合成平台',contractNumber:'C01-003'},
         evidence:[{id:'upload-1',sha256:'b'.repeat(64),adminId:'maker'}]}}]}});
      if(!get&&path.startsWith('/c04-demo/payments/')){
       const body=request.postDataJSON();writes.push({path,body});bank.apply(path,body);return route.fulfill({json:header});
      }
      if(!get&&path==='/owners/owner/files')return route.fulfill({json:{id:'upload-'+(++uploads),name:'合成凭证-'+uploads+'.pdf',mimeType:'application/pdf'}});
      if(!get&&['/owners/owner/fixed-rent','/c04-demo/submit','/c04-demo/rent-confirmation','/c04-demo/review'].includes(path)){
       const body=request.postDataJSON();writes.push({path,body});
       if(path.endsWith('/submit')){header.status='SUBMITTED';header.revision++;}
       if(path.endsWith('/rent-confirmation')){confirmation={...body,recordedBy:'recorder',proofHash:'e'.repeat(64)};header.revision++;}
       if(path.endsWith('/review')){header.status='APPROVED';header.revision++;}
       return route.fulfill({json:header});
      }
     }
    }
    unexpected.push(url.pathname);await route.abort();
   });
   const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
   const field=(label:string)=>page.getByLabel(label,{exact:true});
   const fit=async()=>{
    const offenders=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1?[]:
     Array.from(document.querySelectorAll('*')).filter(el=>el.getBoundingClientRect().right>innerWidth+1)
      .map(el=>[el.tagName,el.className,Math.round(el.getBoundingClientRect().right)]).slice(-8));
    assert.deepEqual(offenders,[],'页面横向溢出 '+width+' '+JSON.stringify(offenders));
   };
   const upload=async(n:number)=>{
    await page.locator('input[type=file]:visible').last().setInputFiles({name:'合成凭证-'+n+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-SYNTHETIC')});
    await expect(page.getByText('合成凭证-'+n+'.pdf',{exact:true})).toBeVisible();
   };
   await page.goto('http://localhost/');
   await click('试算保底租金');await field('对账月份').fill('2026-12');
   await field('投放交接编号').fill('ND-IN-01');await field('实际投放时刻').fill('2026-10-23T11:00');
   await click('查看试算结果');await expect(page.getByText(/本月尚未结束/)).toBeVisible();
   await expect(page.getByRole('button',{name:'编制保底月结单'})).toHaveCount(0);
   await field('对账月份').fill('2026-11');
   for(const [i,day,end] of [[0,'06','10'],[1,'11','12']] as const){
    await click('添加停供或空置');
    if(!i)await field('处理方式').nth(i).selectOption('SUPPLIER');
    await field('记录编号').nth(i).fill('WX-0'+(i+1));await field('事由').nth(i).fill(i?'维修责任待双方核实':'供方维修');
    await field('开始时刻').nth(i).fill('2026-11-'+day+'T00:00');await field('恢复时刻').nth(i).fill('2026-11-'+end+'T00:00');
    await field('事实凭证').nth(i).fill('WX-0'+(i+1));await field('通知到达凭证').nth(i).fill('TZ-0'+(i+1));
    await field('恢复凭证').nth(i).fill('HF-0'+(i+1));if(!i)await field('责任认定依据').fill('RD-01');
   }
   await click('查看试算结果');await click('编制保底月结单');
   await expect(field('已复核收款账户').locator('option')).toHaveCount(2);
   await field('已复核收款账户').selectOption('verified');await upload(1);
   await fit();await page.locator('.c04-start').screenshot({path:join(out,'draft-'+width+'.png')});
   await click('生成月结草稿');await page.getByRole('link',{name:'打开月结草稿'}).click();
   await expect(page.locator('.c04-statement')).toContainText('¥25,000.00');
   assert.equal(writes.length,1);assert.deepEqual(writes[0].body.items,[{input:previews[1],previewDigest:'a'.repeat(64),evidenceFileIds:['upload-1']}]);
   assert.equal(writes[0].body.payableAmount,undefined);assert.equal(writes[0].body.accountVersionId,'verified');
   await expect(page.getByRole('button',{name:'撤回草稿'})).toBeVisible();
   await click('提交结算复核');await click('提交待对账');
   const sheet=page.locator('.c04-statement');
   await expect(sheet).toContainText('待双方确认');await expect(sheet).toContainText('¥1,000.00');
   await expect(page.getByRole('button',{name:'复核结算单'})).toHaveCount(0);
   await expect(page.getByRole('button',{name:'退回重编'})).toBeVisible();
   await fit();await sheet.screenshot({path:join(out,'submitted-'+width+'.png')});
   await click('登记双方确认');await field('对账凭证编号').fill('C04-202611-007');
   await field('合作商确认人').fill('示例代表甲');await field('平台确认人').fill('示例代表乙');
   await field('合作商授权依据').fill('授权书 01');await field('平台授权依据').fill('授权书 02');
   await field('双方确认时间（北京时间）').fill('2026-12-03T10:26');await upload(2);
   await click('保存对账凭证');await expect(sheet).toContainText('待财务复核');
   assert.equal(writes[2].body.statementHash,'d'.repeat(64));assert.equal(writes[2].body.revision,1);
   assert.equal(writes[2].body.confirmedAt,'2026-12-03T10:26:00+08:00');
   await expect(page.getByRole('button',{name:'登记双方确认'})).toHaveCount(0);
   await expect(page.getByRole('button',{name:'登记线下实付'})).toHaveCount(0);
   await click('复核结算单');await field('审核结论').selectOption('APPROVE');await field('核对说明').fill('合成数据核对');
   await click('提交复核结论');await expect(sheet).toContainText('已复核');
   await expect(page.getByRole('button',{name:'登记线下实付'})).toHaveCount(0);
   await expect(page.getByRole('button',{name:'登记付款申请'})).toBeVisible();
   assert.equal(writes.length,4);assert.equal(writes[3].body.revision,2);
   await fit();await sheet.screenshot({path:join(out,'verified-'+width+'.png')});
   await page.evaluate(()=>{window.print=()=>{(window as any).sheet=document.querySelector('.c04-paper')?.textContent;};});
   await click('打印对账单');
   const printed=await page.evaluate(()=>(window as any).sheet);
   assert.match(printed,/合成合作商/);assert.match(printed,/合成平台/);assert.match(printed,/维修责任待双方核实/);
   assert.match(printed,/C04-202611-007/);assert.doesNotMatch(printed,/0000000000001234/);
   assert.equal(await page.locator('body.c04-printing').count(),0);
   if(width===1440){
    await page.emulateMedia({media:'print'});
    await page.locator('body').evaluate(el=>el.classList.add('c04-printing'));
    await expect(page.locator('#root')).toBeHidden();
    await expect(page.locator('.c04-paper')).toBeVisible();
    await page.pdf({path:join(out,'C04-synthetic.pdf'),format:'A4',margin:{top:'14mm',left:'16mm',right:'16mm',bottom:'14mm'}});
   }
   await page.emulateMedia({media:'screen'});
   await exerciseTransfer(page,bank,out,width,writes,fit,upload);
   await exerciseBaseRent(page,out,width,fit,account);
   await exerciseExtraRent(page,out,width,fit,account);
   await exerciseSceneRent(page,out,width,fit,account);
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser?.close();}
});
