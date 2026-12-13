import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {build} from 'vite';
import {checkRecovery} from './statement-recovery-ui-fixture.ts';
import {chromium,expect,type Browser} from '@playwright/test';

test('已确认月结按原车预填新事实，差额、上次原件、不同状态与打印一致',async()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const entry=`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {api} from '/src/core';
 import {PartnerFinance} from '/src/partner-finance';
 import {FixedRentPreview} from '/src/partner-fixed-rent';
 import '/src/style.css';import '/src/ninda-brand.css';import '/src/domain-ui.css';import '/src/partner-luxury-terms.css';
 const identity={ownerId:'owner',vehicleId:'car',vin:'TEST0000000000001',agreementVersionId:'v1'};
 const actor=new URLSearchParams(location.search).get('as')||'operator';
 const caps=actor==='reader'?['partner.settlements.read']:['partner.payments.review','partner.settlements.write','partner.settlements.review','partner.settlements.read','partner.accounts.read','partner.payments.read','partner.payments.record'];
 api.setSession({user:{id:actor,username:'synthetic',role:'OPERATIONS',partnerCapabilities:caps,permissions:['partners.write']},csrfToken:'demo'});
 function App(){
  const [hash,set]=React.useState(location.hash);
  React.useEffect(()=>{const on=()=>set(location.hash);window.addEventListener('hashchange',on);return()=>window.removeEventListener('hashchange',on);},[]);
  return hash.startsWith('#partner-settlements')?React.createElement(PartnerFinance,{rules:false}):React.createElement('div',{className:'lux-terms-read'},React.createElement(FixedRentPreview,{identity,monthlyAmountFen:3000000}));
 }
 createRoot(document.getElementById('root')).render(React.createElement(App));`;
 const result=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  plugins:[{name:'luxury-c04-fixture',resolveId:id=>id==='virtual:test'?id:undefined,load:id=>id==='virtual:test'?entry:undefined}],
  build:{write:false,minify:false,rolldownOptions:{input:'virtual:test'}}});
 const output=(Array.isArray(result)?result[0]:result) as any,assets=new Map<string,any>(output.output.map((item:any)=>['/'+item.fileName,item]));
 const script=output.output.find((item:any)=>item.isEntry).fileName;
 const styles=output.output.filter((item:any)=>item.fileName.endsWith('.css')).map((item:any)=>'<link rel="stylesheet" href="/'+item.fileName+'">').join('');
 const html='<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1">'+styles+'</head><body style="display:block;padding:12px;background:#f3f6fa;overflow:auto;height:auto"><div id="root" style="background:white;padding:18px;max-width:1180px;margin:auto;overflow:visible;height:auto"></div><script type="module" src="/'+script+'"></script></body></html>';
 const out=join(root,'.artifacts','partner-c04-v146');await mkdir(out,{recursive:true});
 let browser:Browser|undefined;
 try{
  try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
  for(const width of [1440,768,390]){
   const page=await browser.newPage({viewport:{width,height:3480}}),writes:any[]=[],previews:any[]=[],unexpected:string[]=[],errors:string[]=[];
   page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(4500);
   const base='/api/admin/partner-settlements';
   const account={id:'verified',ownerId:'owner',status:'APPROVED',accountNumber:'0000000000001234',accountName:'合成合作商',bankName:'示例银行'};
   const header={id:'c04-demo',ownerId:'owner',periodStart:'2026-11-01',periodEnd:'2026-12-01',status:'PAID',createdBy:'maker',
    createdAt:'2026-12-02T01:00:00Z',accountSnapshot:account,revision:7,payableAmount:2500000,explanation:'2026-11 固定保底 · 1 项逐车约定'};
   const agreement={ownerId:'owner',vehicleId:'car',agreementVersionId:'v1',startsAt:'2026-10-20T01:00:00Z',endsAt:'2027-11-30T10:00:00Z',
    vin:'TEST0000000000001',plateNumber:'沪·示例01',number:'C02-021',version:1,signedSha256:'f'.repeat(64),statementDay:5,taxBasis:'含税',
    suspensionTerms:'供方责任停供按约扣减',invoiceTerms:'按约开具发票',paymentTerms:'对账后 7 个工作日内支付'};
   const facts={month:'2026-11',deployments:[{id:'ND-IN-01',startsAt:'2026-10-23T11:00:01+08:00',endsAt:null}],
    events:[{id:'WX-01',kind:'SUPPLIER',startsAt:'2026-11-06T00:00:00+08:00',endsAt:'2026-11-10T00:00:00+08:00',
     reason:'供方维修',noticeRef:'TZ-01',restoredRef:'HF-01',evidenceRef:'WX-01',decisionRef:'RD-01'},
     {id:'WX-02',kind:'REVIEW',startsAt:'2026-11-11T00:00:00+08:00',endsAt:'2026-11-12T00:00:00+08:00',
      reason:'责任待核',noticeRef:'TZ-02',restoredRef:'HF-02',evidenceRef:'WX-02'}]};
   const day=86400000;
   function calculation(days:number){
    const slices=Array.from({length:30},(_,i)=>{
     const review=days===25&&i===10,out=i>=5&&i<9||days===24&&i>=10&&i<12,ts=Date.UTC(2026,10,1+i)-8*3600000;
     return {day:new Date(ts+8*3600000).toISOString().slice(0,10),startsAt:new Date(ts).toISOString(),endsAt:new Date(ts+day).toISOString(),
      durationMs:day,state:out?'SUSPENDED':review?'REVIEW':'PAYABLE',reason:out?'SUPPLIER':review?'REVIEW':i===10?'PAYABLE':'AVAILABLE',
      sourceIds:i===10||i===11&&days===24?['WX-02']:out?['WX-01']:[],deploymentId:'ND-IN-01'};
    });
    return {ruleVersion:'C02_BEIJING_TIME_V1',month:'2026-11',completeMonth:true,monthlyAmountFen:3000000,daysInMonth:30,
     coveredMs:30*day,payableMs:days*day,suspendedMs:(days===24?6:4)*day,reviewMs:days===25?day:0,
     reviewCeilingFen:days===25?100000:0,payableFen:days*100000,vacantMs:0,through:'2026-11-30T16:00:00.000Z',slices};
   }
   const confirmation={documentNumber:'C04-11-A',recordedBy:'recorder',confirmedAt:'2026-12-03T10:00:00+08:00',
    ownerSigner:'示例代表甲',ownerAuthority:'双方授权',platformSigner:'示例代表乙',platformAuthority:'双方授权',
    proofHash:'e'.repeat(64),evidenceFileIds:['bilateral']};
   const preview={mode:'PREVIEW',agreement,digest:'a'.repeat(64),facts,calculation:calculation(25)};
   const line={id:'original',sourceType:'C02_FIXED',category:'FIXED_RENT',payableAmount:2500000,evidenceFileIds:['supply'],
    sourceSnapshot:{preview,parties:{ownerName:'合成合作商',platformName:'合成平台',contractNumber:'C01-003'},
     evidence:[{id:'supply',sha256:'b'.repeat(64),adminId:'maker'}]}};
   const original={...header,lines:[line],feedback:[],payments:[],c04:{status:'VERIFIED',statementHash:'d'.repeat(64),confirmation,
    balance:{phase:'PAID',totalFen:2500000,paidFen:2500000,unpaidFen:0,inFlightFen:0}}};
   const change=(delta:number)=>({
    ...header,createdAt:delta>0?'2026-12-05T02:00:00Z':'2026-12-09T07:00:00Z',id:delta>0?'raised':'lower',status:delta>0?'DRAFT':'OFFSET_REQUIRED',revision:delta>0?0:3,payableAmount:delta,
    lines:[{...line,id:'correction-1',category:'ADJUSTMENT',payableAmount:delta,originalSettlementLineId:delta>0?'original':'prior',
     sourceSnapshot:{...line.sourceSnapshot,preview:{...preview,calculation:calculation(delta>0?26:24),
       facts:{...facts,events:[facts.events[0],{...facts.events[1],kind:delta>0?'PAYABLE':'SUPPLIER',
        reason:delta>0?'责任已核实，可计租':'复查确认为供方停供，补正实际恢复时间',
        endsAt:delta>0?facts.events[1].endsAt:'2026-11-13T00:00:00+08:00',decisionRef:delta>0?'DEC-11':'DEC-12'}]}},
      adjustment:{originalSettlementId:delta>0?'c04-demo':'prior-sheet',originalDocumentNumber:delta>0?'C04-11-A':'C04-11-B',originalStatementHash:'d'.repeat(64),originalProofHash:'e'.repeat(64),
       originalRevision:7,originalAmountFen:delta>0?2500000:100000,originalLineId:delta>0?'original':'prior',previousFen:delta>0?2500000:2600000,updatedFen:delta>0?2600000:2400000,deltaFen:delta,
       rootSettlementId:'c04-demo',increaseFen:Math.max(0,delta),decreaseFen:Math.max(0,-delta),sequence:delta>0?1:2,
       customerRefundFen:0,platformRevenueFen:0,documentNumber:delta>0?'DEC-11':'DEC-12',occurredOn:delta>0?'2026-12-04':'2026-12-08',reason:delta>0?'原待核 1 天已确认计租，附双方责任认定材料':'供方停供 2 天，按实际恢复时间重新计算'}}}],
    c04:{status:delta>0?'DRAFT':'VERIFIED',statementHash:'c'.repeat(64),confirmation:delta>0?null:{...confirmation,documentNumber:'C04-11-C',proofHash:'a'.repeat(64),confirmedAt:'2026-12-10T11:00:00+08:00'}},
    payments:[],feedback:[],
   });
   let uploads=0;
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin==='http://localhost'){
     if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
     const asset=assets.get(url.pathname);
     if(asset)return route.fulfill({body:asset.code||asset.source,contentType:asset.fileName.endsWith('css')?'text/css':'text/javascript'});
     const get=request.method()==='GET';
     if(url.pathname==='/api/admin/partners/owner/fixed-rent/preview'&&!get){
      const body=request.postDataJSON();previews.push(body);
      return route.fulfill({json:{...preview,calculation:calculation(26),digest:'b'.repeat(64)}});
     }
     const path=url.pathname.slice(base.length);
     if(url.pathname.startsWith(base)){
      if(get&&path==='/accounts/owner')return route.fulfill({json:[account]});
      if(get&&path==='/partners')return route.fulfill({json:[{id:'owner',name:'合成合作商',subjectType:'ENTERPRISE'}]});
      if(get&&path==='')return route.fulfill({json:[header]});
      if(get&&path==='/c04-demo')return route.fulfill({json:{...original,c04:{...original.c04,
       adjustments:writes.length?[{id:'raised',originalLineId:'original',payableAmount:100000,status:'DRAFT'}]:[]}}});
      if(get&&path==='/raised')return route.fulfill({json:change(100000)});
      if(get&&path==='/lower')return route.fulfill({json:change(-200000)});
      if(!get&&path==='/owners/owner/files')return route.fulfill({json:{id:'upload-'+(++uploads),name:'合成凭证-'+uploads+'.pdf',mimeType:'application/pdf'}});
      if(!get&&path==='/c04-demo/fixed-adjustment'){
       const body=request.postDataJSON();writes.push({path,body});
       return route.fulfill({json:{id:'raised',revision:0,status:'DRAFT',payableAmount:100000,statementHash:'c'.repeat(64)}});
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
   const visit=async(id:string,actor='operator')=>{
    await page.goto('http://localhost/?as='+actor+'#partner-settlements?ownerId=owner&record='+id+'&view=details');
    await expect(page.locator('.c04-statement')).toContainText('合成合作商');
   };
   await visit('c04-demo','reader');await expect(page.getByRole('button',{name:'按新事实更正'})).toHaveCount(0);
   await visit('c04-demo');await click('按新事实更正');
   await expect(field('投放交接编号')).toHaveValue('ND-IN-01');
   await expect(field('实际投放时刻')).toHaveValue('2026-10-23T11:00:01');
   await expect(field('对账月份')).toHaveCount(0);
   await field('处理方式').nth(1).selectOption('PAYABLE');
   await field('事由').nth(1).fill('责任已核实，可计租');await field('责任认定依据').nth(1).fill('DEC-11');
   await click('重算本月差额');
   const previewPanel=page.locator('.c04-adjustment-preview');
   await expect(previewPanel).toContainText('¥25,000.00');await expect(previewPanel).toContainText('¥26,000.00');
   await expect(previewPanel).toContainText('调增');await expect(previewPanel).toContainText('¥1,000.00');
   await expect(page.getByRole('button',{name:'编制保底月结单'})).toHaveCount(0);
   await fit();await page.locator('.c04-corrections .fixed-preview').screenshot({path:join(out,'edit-'+width+'.png')});
   await previewPanel.screenshot({path:join(out,'comparison-'+width+'.png')});
   await click('编制更正单');await field('已复核收款账户').selectOption('verified');
   await field('新事实发生日期').fill('2026-12-04');await field('新事实凭证编号').fill('DEC-11');
   await field('差异与更正原因').fill('原待核 1 天已确认计租，附双方责任认定材料');await upload(1);await fit();
   await click('生成更正草稿');await page.getByRole('link',{name:'打开更正草稿'}).click();
   const sheet=page.locator('.c04-statement');
   await expect(sheet).toContainText('固定保底更正单');await expect(sheet).toContainText('C04-11-A');
   assert.equal(writes.length,1);const body=writes[0].body;
   assert.equal(body.amount,undefined);assert.equal(body.payableAmount,undefined);assert.equal(body.revision,7);
   assert.equal(body.originalLineId,'original');assert.equal(body.statementHash,original.c04.statementHash);
   assert.deepEqual(body.input,previews[0]);assert.equal(body.previewDigest,'b'.repeat(64));
   assert.equal(body.input.events[1].decisionRef,'DEC-11');assert.equal(body.input.deployments[0].startsAt,facts.deployments[0].startsAt);
   await expect(sheet.locator('.c04-totals')).toContainText('¥1,000.00');
   await fit();await sheet.screenshot({path:join(out,'raised-'+width+'.png')});
   await page.getByRole('link',{name:'查看上次单据'}).click();
   await expect(sheet).toContainText('月度对账单');await expect(sheet).toContainText('已付清');
   await expect(page.getByRole('button',{name:'按新事实更正'})).toHaveCount(0);
   await expect(page.getByRole('link',{name:/查看后续更正/})).toHaveCount(1);
   await visit('lower','reviewer');
   await expect(sheet).toContainText('调减待处理');await expect(sheet).toContainText('未自动抵销');
   await expect(sheet).toContainText('第 7 版');await expect(sheet).toContainText('上次明细金额 ¥1,000.00');
   await expect(page.getByRole('button',{name:'登记付款申请'})).toHaveCount(0);
   await expect(page.locator('.c04-paper')).toContainText('供方停供 2 天');
   await expect(sheet.locator('.c04-totals')).toContainText('¥2,000.00');
   await expect(sheet.locator('.c04-totals')).toContainText('¥26,000.00');
   await expect(page.locator('.c04-paper')).toContainText('¥24,000.00');
   await fit();await sheet.screenshot({path:join(out,'reduced-'+width+'.png')});
   if(width===1440){
    await page.emulateMedia({media:'print'});await page.locator('body').evaluate(el=>el.classList.add('c04-printing'));
    await page.pdf({path:join(out,'adjustment.pdf'),format:'A4',margin:{top:'14mm',left:'16mm',right:'16mm',bottom:'14mm'}});
   }
   await checkRecovery(page,out,width,visit,fit,change(-200000),change(100000));
   assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser?.close();}
});
