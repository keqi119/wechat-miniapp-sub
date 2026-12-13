import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

test('owner revenue opens only reviewed statements, updates payment balances and clears revoked details',{timeout:75000},async()=>{
 const root=fileURLToPath(new URL('../..',import.meta.url)),out=root+'/.artifacts/c04-portal/';
 await mkdir(out,{recursive:true});
 const server=await createServer({configFile:false,root,logLevel:'error',server:{host:'127.0.0.1',port:0}});
 await server.listen();
 const origin='http://127.0.0.1:'+(server.httpServer!.address() as any).port;
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  for(const width of [390,1440]){
   const page=await browser.newPage({viewport:{width,height:1150}});
   const errors:string[]=[];
   page.on('pageerror',e=>errors.push(e.message));
   let withdrawn=false,opened=0;
   const partial={id:'reviewed',periodStart:'2026-11-01',periodEnd:'2026-12-01',status:'APPROVED',explanation:'模拟月结单',payableAmount:2500000,
    paymentProgress:{phase:'PARTIAL',currentState:'CONFIRMED_PAID',paidFen:1000000,unpaidFen:1500000,inFlightFen:0}};
   const inFlight={...partial,status:'PAYMENT_RECORDED',paymentProgress:{...partial.paymentProgress,phase:'IN_FLIGHT',currentState:'NOT_CREDITED',inFlightFen:900000}};
   await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    assert.equal(url.origin,origin);assert.equal(route.request().method(),'GET');
    if(!url.pathname.startsWith('/owner/api/'))return route.continue();
    const path=url.pathname.slice('/owner/api'.length);
    let body:unknown;
    if(path==='/config')body={enabled:true,mode:'PARTNER_READONLY'};
    else if(path==='/legal'||path==='/legal-signing')body={documents:['terms','privacy'].map(type=>({id:type,type,version:1,title:type,content:'合成文案'}))};
    else if(path==='/auth/me')body={mode:'PARTNER_READONLY',viewer:{maskedMobile:'138****0000'},csrfToken:randomUUID(),expiresAt:'2099-01-01',scopes:[{ownerId:'owner',accessVersion:3}]};
    else if(path==='/owners')body=[{ownerId:'owner',name:'合成合作商',subjectType:'ENTERPRISE',mode:'PARTNER_READONLY',accessVersion:3,vehicleCount:1}];
    else if(path==='/owners/owner')body={id:'owner',name:'合成合作商',mode:'PARTNER_READONLY',accessVersion:3,subjectType:'ENTERPRISE',companyAdmin:{maskedMobile:'138****0000'}};
    else if(path==='/owners/owner/agreements')body={items:[]};
    else if(path==='/owners/owner/cooperation-vehicles')body={items:[],total:0,models:[]};
    else if(path==='/owners/owner/revenue')body={totals:{receivedAmount:0,refundedAmount:0,netAmount:0,partnerAmount:0,platformAmount:0},groups:[],items:[],total:0,page:1,pageSize:20,incompleteCount:0,filters:{agreements:[],models:[],vehicles:[]}};
    else if(path==='/owners/owner/settlements')body=[partial,{...partial,id:'secret',status:'DRAFT',explanation:'禁止展示'}];
    else if(path==='/owners/owner/settlements/reviewed'){
     opened++;
     if(withdrawn)return route.fulfill({status:403,json:{error:{code:'PARTNER_ACCESS_DENIED',message:'访问权限已变化'}}});
     body={...inFlight,lines:[{id:'line',explanation:'模拟车 · 固定保底租金',payableAmount:2500000}],account:{bankName:'模拟银行',accountNumber:'0000000000001234'}};
    }else return route.fulfill({status:404,json:{error:{message:'合成未知路径'}}});
    return route.fulfill({json:body});
   });
   await page.goto(origin+'/owner.html#/owners/owner/revenue');
   const toggle=page.getByRole('button',{name:'对账与付款进度',exact:true});
   await expect(toggle).toBeVisible();await toggle.click();
   const list=page.locator('.c04-statements');
   const item=list.getByRole('button',{name:/2026-11-01/});
   await expect(item).toHaveCount(1);await expect(item).toContainText('2026-11-01 至 2026-11-30');await expect(item).toContainText('部分已付');await item.click();
   await expect(item).toContainText('未到账，正在核查');
   const detail=list.locator('.partner-settlement-detail');
   for(const text of ['已核实付款','10,000.00','待付余额','15,000.00','其中处理中','9,000.00','尾号待核对'])await expect(detail).toContainText(text);
   await expect(list.getByText('未到账，正在核查',{exact:true})).toHaveCount(1);
   assert.doesNotMatch(await list.innerText(),/0000000000001234|禁止展示|部分已付/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
   await list.screenshot({path:out+'payments-'+width+'.png'});
   await toggle.click();await expect(list).toHaveCount(0);await toggle.click();await expect(item).toBeVisible();
   withdrawn=true;await item.click();
   await expect(detail).toHaveCount(0);await expect(item).toHaveCount(0);await expect(list).toHaveCount(0);
   assert.equal(opened,2);assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();await server.close();}
});
