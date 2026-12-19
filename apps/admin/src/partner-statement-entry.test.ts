import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';

import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium, expect, type Browser} from '@playwright/test';

test('月结从后台实际导航进入，按授权查阅、刷新与返回，账户权限和历史引导独立', async () => {
 const root=fileURLToPath(new URL('..',import.meta.url));
 const built=await build({configFile:false,root,logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'entry-fixture',resolveId:id=>id==='virtual:entry'?id:undefined,load:id=>id==='virtual:entry'?`import React from 'react';import {createRoot} from 'react-dom/client';import {App} from '/src/App';import '/src/style.css';import '/src/ninda-brand.css';import '/src/seven-module.css';import '/src/domain-ui.css';createRoot(document.getElementById('root')).render(React.createElement(App));`:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:entry'}}});
 const output=(Array.isArray(built)?built[0]:built) as {output:{type:string;fileName:string;code?:string;source?:string|Uint8Array}[]};
 const assets=new Map(output.output.map(a=>['/'+a.fileName,a]));
 const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${output.output.filter(a=>a.fileName.endsWith('.css')).map(a=>`<link rel="stylesheet" href="/${a.fileName}">`).join('')}</head><body><div id="root"></div><script type="module" src="/${output.output.find(a=>a.type==='chunk')!.fileName}"></script></body></html>`;
 const server=createServer((req,res)=>{const a=assets.get(new URL(req.url!,'http://localhost').pathname);res.setHeader('Content-Type',a?a.fileName.endsWith('.css')?'text/css':a.fileName.endsWith('.png')?'image/png':'text/javascript':'text/html');res.end(a?a.code||a.source:html);});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 let browser:Browser|undefined;
 try{
  try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
  const page=await browser.newPage({viewport:{width:1440,height:1000}});const requests:string[]=[],errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  let role='ADMIN',caps:string[]=[],permissions=['*'];
  await page.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());assert.equal(url.origin,origin,'Only synthetic loopback data');if(!url.pathname.startsWith('/api/'))return route.continue();assert.equal(req.method(),'GET','Discovery must not grant permissions or modify business records');const path=url.pathname.slice(4);requests.push(path);
   let json:unknown={items:[],total:0};
   if(path==='/admin/auth/me')json={user:{id:'staff',username:'synthetic',name:'本地运营',role,permissions,partnerCapabilities:caps},csrfToken:'local'};
   else if(path==='/admin/partner-settlements/partners')json={items:[{id:'owner-b',name:'乙方示例',subjectType:'ENTERPRISE'},{id:'owner-c',name:'丙方示例',subjectType:'INDIVIDUAL'}],total:2};
   else if(path==='/admin/partner-settlements'&&url.searchParams.get('ownerId')==='owner-b')json={items:[{id:'sheet',ownerId:'owner-b',periodStart:'2026-11-01',periodEnd:'2026-12-01',payableAmount:820051,status:'DRAFT',revision:1}],total:1};
   else if(path==='/admin/partner-settlements/sheet')json={id:'sheet',ownerId:'owner-b',status:'DRAFT',revision:1,periodStart:'2026-11-01',periodEnd:'2026-12-01',payableAmount:820051,explanation:'乙方月结示例',lines:[],payments:[]};
   return route.fulfill({json});
  });
  const main=page.getByRole('main'),nav=page.getByRole('navigation',{name:'主导航',exact:true});
  const entry=nav.getByRole('menuitem',{name:'合作商对账结算',exact:true});
  const calls=()=>requests.filter(p=>p.startsWith('/admin/partner-settlements'));
  // A global wildcard and ordinary partner access never authorize financial data.
  await page.goto(origin+'/?admin#partner-settlements');
  await expect(main.getByRole('heading',{name:'当前账号无权访问此模块'})).toBeVisible();
  await expect(entry).toHaveCount(0);assert.equal(calls().length,0);
  role='FINANCE';permissions=['bills.read','partner-settlements.read'];
  caps=['partner.accounts.read'];requests.length=0;
  await page.goto(origin+'/?accounts#partner-settlements');
  await expect(main).toContainText('无此合作业务读取能力');
  await expect(entry).toHaveCount(0);assert.equal(calls().length,0);
  caps=['partner.settlements.read'];requests.length=0;
  await page.goto(origin+'/?finance#partner-settlements');
  await expect(main.getByRole('heading',{name:'合作商对账结算',exact:true})).toBeVisible();
  await expect(entry).toHaveClass(/ant-menu-item-selected/);
  await expect(main).not.toContainText('历史合作财务记录');
  const owner=main.getByRole('combobox',{name:'合作商',exact:true});
  await owner.selectOption('owner-b');
  await expect(main.getByText('结算记录',{exact:true}).first()).toBeVisible();
  await expect(main.getByText('收款账户与独立复核')).toHaveCount(0);
  await expect(main.getByText('手工编制结算单')).toHaveCount(0);
  await expect(main.getByText('读取收退款')).toHaveCount(0);
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:850});
   await expect(main.getByRole('button',{name:'查看办理'})).toBeVisible();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   const heading=main.getByRole('heading',{name:'合作商对账结算',exact:true});
   await expect.poll(()=>heading.evaluate(h=>{const r=h.getBoundingClientRect();return h.contains(document.elementFromPoint(r.left+4,r.top+r.height/2));})).toBe(true);
   await expect.poll(()=>owner.evaluate(h=>{const r=h.getBoundingClientRect();return h.contains(document.elementFromPoint(r.left+4,r.top+r.height/2));})).toBe(true);
   if(width===390){
    const menu=page.getByRole('button',{name:'打开导航',exact:true});
    await expect(menu).toHaveAttribute('aria-expanded','false');
    await expect(page.locator('.inherited-admin-sider')).toHaveCSS('width','0px');
    await menu.click();
    await expect(entry).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(page.locator('.inherited-admin-sider')).toHaveCSS('width','0px');
    await expect(owner).toHaveValue('owner-b');
   }
   await page.screenshot({path:root+'/.artifacts/monthly-entry/list-'+width+'.png'});
   await main.getByRole('button',{name:'查看办理'}).first().click({trial:true});
  }
  await page.setViewportSize({width:1440,height:920});
  await main.getByRole('button',{name:'查看办理'}).first().click();
  await expect(main).toContainText('乙方月结示例');
  await expect(main.getByRole('button',{name:'提交结算单'})).toHaveCount(0);
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('ownerId'),'owner-b');
  await page.reload();
  await expect(main).toContainText('乙方月结示例');
  await main.getByRole('button',{name:'返回列表'}).first().click();
  await expect(owner).toHaveValue('owner-b');
  await owner.selectOption('owner-c');
  await expect(main).not.toContainText('乙方月结示例');
  await owner.selectOption('');
  await expect(main).toContainText('选择合作商');
  await page.goBack();
  await expect(owner).toHaveValue('owner-c');
  await page.goForward();
  await expect(owner).toHaveValue('');
  assert.ok(calls().includes('/admin/partner-settlements/partners'));
  assert.ok(calls().includes('/admin/partner-settlements/sheet'));
  assert.equal(requests.some(p=>p.startsWith('/admin/partners')||p.includes('/accounts/')),false);
  requests.length=0;
  await page.goto(origin+'/?scope#partner-settlements?ownerId=owner-b&ownerId=owner-c&record=sheet');
  await expect(main).toContainText('重新选择合作商');
  assert.equal(calls().some(p=>p!=='/admin/partner-settlements/partners'),false);
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));}
});
