import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium,expect,type Browser,type Page,type Route} from '@playwright/test';
let browser:Browser,output:any[];
const root=fileURLToPath(new URL('../..',import.meta.url)),screenshots=fileURLToPath(new URL('../../node_modules/.cache/luxury-confirmation-ui/',import.meta.url));
const titles=['主驾订阅交易确认单','用车段启用及暂停确认单','场景换用确认单','月度核验及最终结算单'];
function model(orderId='o1',empty=false){return {schema:'LUXURY_CONFIRMATION_FORMS_V1',templateVersion:'V0.4',orderId,sourceHash:(orderId==='o1'?'a':'b').repeat(64),generatedAt:'2026-12-03T08:00:00.000Z',notice:'本表由订单记录自动生成，请核对内容。各方确认、签署及收付状态以对应业务记录为准。',forms:empty?[]:['TRANSACTION','SEGMENT','SCENE','SETTLEMENT'].map((type,i)=>({id:['transaction','segment:s1','scene:missing','monthly:m1'][i],type,title:titles[i],instanceLabel:i===2?'尚无场景预约':orderId+' 合成记录 '+i,status:i===2?'DRAFT':'READY',missingCount:i===2?1:0,rows:[{key:'fact',label:i===2?'场景预约':'签约事实',value:i===2?'待补录':orderId+' 的真实资料 '+i,state:i===2?'MISSING':'AVAILABLE',source:'本单冻结业务记录',...(i===2?{missingHint:'在用车事务与权益的场景预约中办理'}:{})}]}))};}
before(async()=>{
 const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {api} from '/src/core';import {ConfirmationForms} from '/src/luxury/confirmation-forms';import {OrderWorkspace} from '/src/order-workspace';import '/src/style.css';import '/src/ninda-brand.css';import '/src/seven-module.css';import '/src/domain-ui.css';
 const flags=new URLSearchParams(location.search);function session(allowed=true){api.setSession({user:{id:'staff',username:'测试运营',role:allowed?'OPERATIONS':'SUPPORT',permissions:allowed?['*']:['orders.read']},csrfToken:'local'});}session(!flags.has('denied'));window.changeSession=session;
 function App(){const[id,setId]=useState('o1');window.changeOrder=setId;const entity={id,revision:1,status:'AWAITING_CONTRACT',contractMode:'ELECTRONIC',businessKind:'LUXURY_MAINCAR',finalPlanSnapshot:{mainCarSnapshot:{schema:'LUXURY_MAINCAR_SEGMENTED_V1',segmentedPolicy:{commercialRevision:flags.has('legacy')?'OLD':'LUXURY_MAINCAR_COMMERCIAL_V2'}}}};return flags.has('workspace')?<div style={{height:'100vh'}}><OrderWorkspace entity={entity} status="待签约" actions={null} onRefresh={()=>{}} renderValues={()=>null}/></div>:<main style={{maxWidth:1050,margin:'24px auto',padding:24}}><ConfirmationForms orderId={id} disabled={false} refreshKey={0}/></main>;}createRoot(document.getElementById('root')).render(<App/>);`;
 const result=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'confirmation-ui',resolveId:id=>id==='virtual:confirmation.tsx'?id:undefined,load:id=>id==='virtual:confirmation.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:confirmation.tsx'}}});
 output=((Array.isArray(result)?result[0]:result) as any).output;browser=await chromium.launch({headless:true}).catch((e:Error)=>{if(!e.message.includes("Executable doesn't exist"))throw e;return chromium.launch({channel:'chrome',headless:true});});
});
after(async()=>{await browser?.close();});
function processView(orderId:string){return {version:1,orderId,orderRevision:1,currentStep:'CONTRACT',steps:['APPLICATION','CONTRACT','PAYMENT','DELIVERY','IN_USE','RETURN','SETTLEMENT'].map(key=>({key,label:key,state:key==='CONTRACT'?'CURRENT':'WAITING',summary:'依据本单真实记录',checks:[],actions:[]})),blockers:[],attention:[],related:{archives:[],tasks:[],handovers:[],settlements:[],bills:[]}};}
type Options={query?:string;read?:(orderId:string,route:Route)=>Promise<unknown>|unknown;pdf?:(route:Route)=>Promise<unknown>|unknown};
async function fixture(options:Options={}){
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(6000);const requests:string[]=[],errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{const r=route.request(),u=new URL(r.url());assert.equal(u.origin,'https://confirmation.test');assert.equal(r.method(),'GET','Confirmation UI must never mutate a business record');
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'+output.filter(a=>a.fileName.endsWith('.css')).map(a=>'<link rel="stylesheet" href="/'+a.fileName+'">').join('')+'<div id="root"></div><script type="module" src="/'+output.find(a=>a.isEntry).fileName+'"></script>'});
  const asset=output.find(a=>'/'+a.fileName===u.pathname);if(asset)return route.fulfill({contentType:asset.code?'text/javascript':'text/css',body:asset.code||asset.source||''});
  requests.push(u.pathname+u.search);
  if(u.pathname.endsWith('/pdf'))return options.pdf?options.pdf(route):route.fulfill({contentType:'application/pdf',body:'%PDF-1.4\n% synthetic isolated preview\n%%EOF'});
  if(u.pathname.endsWith('/confirmation-forms')){const id=u.pathname.split('/')[5];return options.read?options.read(id,route):route.fulfill({json:model(id)});}
  if(u.pathname.startsWith('/api/admin/orders/')&&u.pathname.endsWith('/workspace')){const id=u.pathname.split('/')[4];return route.fulfill({json:{orderId:id,process:processView(id)}});}
  if(u.pathname.includes('/electronic-documents/workspace/'))return route.fulfill({json:{orderId:u.pathname.split('/').at(-1),permissions:{prepare:false},readiness:[],related:{}}});
  if(u.pathname==='/api/admin/electronic-documents')return route.fulfill({json:{items:[],total:0,page:1,pageSize:20}});
  throw Error('Unexpected read '+u.pathname);
 });await page.goto('https://confirmation.test/'+(options.query||'')+'#orders?record=o1&view=contracts');return {page,requests,errors};
}
test('R4 signed orders identify the M06 confirmation and retain the current order data',async()=>{
 const {page,errors}=await fixture({read:(id,r)=>r.fulfill({json:{...model(id),templateVersion:'R4'}})});
 try{
  await expect(page.getByRole('heading',{name:'M06 · 主驾订阅交易与交还确认单'})).toBeVisible();
  await expect(page.getByText('o1 的真实资料 0',{exact:true})).toBeVisible();
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
test('four form types stay inside order contracts and V1 orders have no new entry',async()=>{
 const f=await fixture({query:'?workspace=1'});try{await expect(f.page.getByRole('region',{name:'交易与交还确认单',exact:true})).toBeVisible();await expect(f.page.getByRole('tab',{name:'交易与交还确认单'})).toHaveCount(0);await expect(f.page.getByText('o1 的真实资料 0',{exact:true})).toBeVisible();await mkdir(screenshots,{recursive:true});await f.page.screenshot({path:screenshots+'confirmation-forms-order.png',fullPage:true});await f.page.getByRole('tab',{name:'车辆交接',exact:true}).click();await expect(f.page.getByRole('region',{name:'交易与交还确认单',exact:true})).not.toBeVisible();assert.deepEqual(f.errors,[]);}finally{await f.page.close();}
 const old=await fixture({query:'?workspace=1&legacy=1'});try{await expect(old.page.getByRole('heading',{name:'合同与协议',level:3,exact:true})).toBeVisible();await expect(old.page.getByRole('region',{name:'交易与交还确认单',exact:true})).toHaveCount(0);assert.ok(!old.requests.some(p=>p.includes('confirmation-forms')));}finally{await old.page.close();}
});
test('selects actual instances and displays missing facts without duplicate input or implied signature',async()=>{
 const {page,errors}=await fixture();try{await expect(page.getByText(/各方确认、签署及收付状态/)).toBeVisible();await page.getByLabel('确认单类型',{exact:true}).selectOption('SCENE');await expect(page.getByText('在用车事务与权益的场景预约中办理',{exact:true})).toBeVisible();await expect(page.getByText('待补录 1 项',{exact:true})).toBeVisible();await expect(page.locator('input,textarea')).toHaveCount(0);await page.getByLabel('确认单类型',{exact:true}).selectOption('SETTLEMENT');await expect(page.getByText('o1 的真实资料 3',{exact:true})).toBeVisible();await expect(page.getByText('资料已汇总，请核对内容',{exact:true})).toBeVisible();await mkdir(screenshots,{recursive:true});await page.screenshot({path:screenshots+'confirmation-forms.png',fullPage:true});assert.deepEqual(errors,[]);}finally{await page.close();}
});
test('empty and cross-order responses cannot expose or download another record',async()=>{
 for(const mode of ['empty','foreign']){const f=await fixture({read:(_,r)=>r.fulfill({json:model(mode==='foreign'?'other':'o1',mode==='empty')})});try{await expect(f.page.getByText(mode==='empty'?'本单暂无可汇总的确认单。':'确认单资料与当前订单或版本不一致，请重新读取。',{exact:true})).toBeVisible();await expect(f.page.getByRole('button',{name:'下载 PDF',exact:true})).toHaveCount(0);}finally{await f.page.close();}}
});
test('permissions stop requests and server denial clears private form values',async()=>{
 const denied=await fixture({query:'?denied=1'});try{await expect(denied.page.getByText('当前岗位无权读取交易与交还确认单。',{exact:true})).toBeVisible();assert.equal(denied.requests.length,0);}finally{await denied.page.close();}
 let fail=false;const f=await fixture({read:(_,r)=>fail?r.fulfill({status:403,json:{error:{code:'FORBIDDEN',message:'当前岗位无权读取确认单'}}}):r.fulfill({json:model()})});try{await expect(f.page.getByText('o1 的真实资料 0',{exact:true})).toBeVisible();fail=true;await f.page.getByRole('button',{name:'刷新确认单',exact:true}).click();await expect(f.page.getByRole('alert')).toContainText('无权读取');await expect(f.page.getByText('o1 的真实资料 0',{exact:true})).toHaveCount(0);await expect(f.page.getByRole('button',{name:'下载 PDF',exact:true})).toHaveCount(0);}finally{await f.page.close();}
});
test('late order response and session change never retain another identity data',async()=>{
 let release!:()=>void;const wait=new Promise<void>(r=>release=r);const f=await fixture({read:async(id,r)=>{if(id==='o1')await wait;await r.fulfill({json:model(id)}).catch(()=>{});}});try{await expect.poll(()=>f.requests.some(p=>p.includes('/o1/confirmation-forms'))).toBe(true);await f.page.evaluate(()=>{(window as any).changeOrder('o2');});await expect(f.page.getByText('o2 的真实资料 0',{exact:true})).toBeVisible();release();await expect(f.page.getByText('o1 的真实资料 0',{exact:true})).toHaveCount(0);await f.page.evaluate(()=>{(window as any).changeSession(false);});await expect(f.page.getByText('当前岗位无权读取交易与交还确认单。',{exact:true})).toBeVisible();await expect(f.page.getByText('o2 的真实资料 0',{exact:true})).toHaveCount(0);}finally{release();await f.page.close();}
});
test('PDF download pins source and a conflict requires fresh form read, never silent retry',async()=>{
 let conflict=true;const f=await fixture({pdf:r=>conflict?r.fulfill({status:409,json:{error:{code:'CONFIRMATION_SOURCE_CHANGED',message:'来源已变化'}}}):r.fulfill({contentType:'application/pdf',body:'%PDF-1.4\n% synthetic\n%%EOF'})});try{await f.page.getByRole('button',{name:'下载 PDF',exact:true}).click();await expect(f.page.getByRole('alert')).toContainText('资料已变化，请刷新确认单后重新核对');await expect(f.page.getByRole('button',{name:'下载 PDF',exact:true})).toBeDisabled();assert.equal(f.requests.filter(p=>p.includes('/pdf')).length,1);assert.ok(f.requests.at(-1)?.endsWith('expectedSourceHash='+'a'.repeat(64)));conflict=false;await f.page.getByRole('button',{name:'刷新确认单',exact:true}).click();await expect(f.page.getByRole('button',{name:'下载 PDF',exact:true})).toBeEnabled();const download=f.page.waitForEvent('download');await f.page.getByRole('button',{name:'下载 PDF',exact:true}).click();assert.match((await download).suggestedFilename(),/主驾订阅交易确认单.*\.pdf$/);}finally{await f.page.close();}
});
test('failed PDF reads show retryable errors and forbidden PDF clears the table',async()=>{
 for(const status of [503,403]){const f=await fixture({pdf:r=>r.fulfill({status,json:{error:{code:status===403?'FORBIDDEN':'UNAVAILABLE',message:'文件暂不可读取'}}})});try{await f.page.getByRole('button',{name:'预览 PDF',exact:true}).click();await expect(f.page.getByRole('alert')).toBeVisible();await expect(f.page.locator('iframe')).toHaveCount(0);if(status===403)await expect(f.page.getByText('o1 的真实资料 0',{exact:true})).toHaveCount(0);else await expect(f.page.getByRole('button',{name:'预览 PDF',exact:true})).toBeEnabled();}finally{await f.page.close();}}
});
test('multiple records select the exact bound instance and reject non-PDF bytes',async()=>{
 const f=await fixture({read:(_,r)=>{const v=model();v.forms.push({...v.forms[1],id:'segment:s2',instanceLabel:'第二用车段',rows:[{...v.forms[1].rows[0],value:'第二段独立资料'}]});return r.fulfill({json:v});},pdf:r=>r.fulfill({contentType:'application/pdf',body:'<html>not a PDF</html>'})});
 try{await f.page.getByLabel('确认单类型',{exact:true}).selectOption('SEGMENT');await f.page.getByLabel('本单业务记录',{exact:true}).selectOption('segment:s2');await expect(f.page.getByText('第二段独立资料',{exact:true})).toBeVisible();await f.page.getByRole('button',{name:'下载 PDF',exact:true}).click();await expect(f.page.getByRole('alert')).toContainText('文件不是有效 PDF');assert.ok(f.requests.at(-1)?.includes('/segment%3As2/pdf?expectedSourceHash='));}finally{await f.page.close();}
});
test('an in-flight PDF is cancelled when switching orders and cannot create a stale download',async()=>{
 let release!:()=>void;const wait=new Promise<void>(r=>release=r);const f=await fixture({pdf:async r=>{await wait;await r.fulfill({contentType:'application/pdf',body:'%PDF-1.4\n% stale\n%%EOF'}).catch(()=>{});}});let downloads=0;f.page.on('download',()=>downloads++);
 try{await f.page.getByRole('button',{name:'下载 PDF',exact:true}).click();await expect.poll(()=>f.requests.some(p=>p.includes('/pdf'))).toBe(true);await f.page.evaluate(()=>{(window as any).changeOrder('o2');});await expect(f.page.getByText('o2 的真实资料 0',{exact:true})).toBeVisible();release();await f.page.getByLabel('确认单类型',{exact:true}).selectOption('SCENE');await expect(f.page.getByText('待补录 1 项',{exact:true})).toBeVisible();assert.equal(downloads,0);await expect(f.page.locator('iframe')).toHaveCount(0);}finally{release();await f.page.close();}
});
test('long Chinese sources remain readable and preview closes when changing the selected form',async()=>{
 const f=await fixture({read:(id,r)=>{const v=model(id);v.forms[0].rows.push({key:'extended',label:'交还记录与实际履行依据',value:'已核验来源和待补录事实分别记录。'.repeat(30),state:'AVAILABLE',source:'关联本单冻结确认记录及实际交接记录；没有发生的事实不能预填为已完成。'.repeat(5)});return r.fulfill({json:v});}});
 try{await f.page.getByRole('button',{name:'预览 PDF',exact:true}).click();await expect(f.page.getByTitle('确认单 PDF 预览',{exact:true})).toHaveCount(1);await f.page.getByLabel('确认单类型',{exact:true}).selectOption('SCENE');await expect(f.page.locator('iframe')).toHaveCount(0);await f.page.getByLabel('确认单类型',{exact:true}).selectOption('TRANSACTION');await f.page.setViewportSize({width:390,height:844});await expect(f.page.getByText('交还记录与实际履行依据',{exact:true})).toBeVisible();assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await f.page.screenshot({path:screenshots+'confirmation-forms-mobile.png',fullPage:true});}finally{await f.page.close();}
});
