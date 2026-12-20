import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {build} from 'vite';
import {chromium,expect,type Browser,type Page} from '@playwright/test';
let server:Server,browser:Browser,origin:string;
before(async()=>{
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {FieldApp} from '/src/field/App';import '/src/field/styles.css';import '/src/field/ninda-brand.css';function Probe(){React.useEffect(()=>{window.fieldSetups=(window.fieldSetups||0)+1;},[]);return React.createElement(FieldApp);}createRoot(document.getElementById('root')).render(React.createElement(React.StrictMode,null,React.createElement(Probe)));`;
 const built=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development'),'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'field-phase-before',enforce:'pre',load(id){if(process.env.FIELD_BASELINE!=='1')return;for(const name of ['App.tsx','forms.ts','client.ts','OfflineReceipt.tsx'])if(id.replaceAll('\\','/').endsWith('/src/field/'+name))return readFileSync(new URL('../../../tmp/admin-field-batches-ui-baseline/before/apps/admin/src/field/'+name,import.meta.url),'utf8');}},{name:'field-batches',resolveId:id=>id==='virtual:field-batches'?id:undefined,load:id=>id==='virtual:field-batches'?entry:undefined}],build:{write:false,minify:false,assetsInlineLimit:1000000,rolldownOptions:{input:'virtual:field-batches'}}});
 const out=(Array.isArray(built)?built[0]:built) as {output:{type:string;code?:string;source?:string}[]},script=out.output.find(i=>i.type==='chunk')!.code!,css=out.output.filter(i=>i.type==='asset').map(i=>i.source||'').join('\n');
 server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/entry.js'?'text/javascript':'text/html');res.end(req.url==='/entry.js'?script:`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><style>${css}</style><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`);});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 try{browser=await chromium.launch({headless:true});}catch(e){if(!(e instanceof Error)||!e.message.includes("Executable doesn't exist"))throw e;browser=await chromium.launch({channel:'chrome',headless:true});}
});
after(async()=>{await browser?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));});
const task=(type='SWAP_RETURN',id='task')=>({id,orderId:'order',type,status:'ASSIGNED',version:3,batchKey:'server-batch-'+id,changeId:type.startsWith('SWAP')?'change':null,quoteId:type.startsWith('SWAP')?'quote-1':null,termsVersionId:null,vehicleId:'vehicle-'+id,vehicleAssignmentId:type==='SWAP_DELIVERY'?null:'assignment',note:'',draft:{actualAt:'2026-10-31T01:00:00.000Z',readingKm:100,batteryPercent:80,place:'真实现场',accessories:'钥匙',condition:'良好',openItems:'无',resolutionPlan:'无',resolutionNote:'',fileIds:['evidence']},files:[{id:'evidence',name:'当前私有材料.pdf',mimeType:'application/pdf',size:20}],vehicleTitle:'车辆-'+id,plateNumber:'合成车牌',customerName:'私有客户',minReadingKm:100,canEdit:true,contextChanged:false,sourceBlockers:[],contractMode:'OFFLINE',canRecordPhysicalReceipt:true,physicalReceipt:null,offlineReceipt:null,handover:null});
const failure=(status:number,code='READ_FAILED')=>({status,json:{error:{code,message:'本次读取被拒绝或失败'}}});
async function mock(page:Page,handler:(path:string,method:string,body:any)=>any){page.setDefaultTimeout(4000);page.on('pageerror',e=>console.error('FIELD_PAGE_ERROR',e.message));await page.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());assert.equal(url.origin,origin,'synthetic routes only');if(!url.pathname.startsWith('/api/'))return route.continue();const path=url.pathname.slice(4);if(path==='/admin/auth/me'||path==='/admin/auth/login')return route.fulfill({json:{user:{id:'field',role:'FIELD',username:'field',permissions:['field-tasks.read','field-tasks.write']},csrfToken:'test-csrf'}});const result=await handler(path,req.method(),req.headers()['content-type']?.includes('application/json')?req.postDataJSON():req.postData());if(result==='abort')return route.abort('failed');await route.fulfill(typeof result?.status==='number'?result:{json:result});});}
async function open(page:Page){page.setDefaultTimeout(4000);await page.goto(origin+'/field.html');await page.locator('.task-card').first().click();await expect(page.getByRole('heading',{name:'现场记录',exact:true})).toBeVisible();}

test('主驾现场交车 · 已存秒、填入当前北京时间及异议修订保存均保留至秒',async()=>{
 const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York'});
 const initial=task('DELIVERY'),segmentId='current';
 const row={...initial,batchKey:`DELIVERY:SEGMENT:${segmentId}`,contractMode:'ELECTRONIC',vehicleAssignmentId:null,
  draft:{...initial.draft,actualAt:'2026-12-21T02:07:10.000Z',resolutionNote:'已核对现场时间'},
  handover:{id:'old',status:'OBJECTION_SUBMITTED',confirmationMode:'ONLINE_RECORD',revision:1,responseReason:'请核对时间'}};
 const saved:string[]=[];
 await page.clock.setFixedTime(new Date('2026-12-21T02:08:59.428Z'));
 await mock(page,(path,method,body)=>{
  if(method==='GET')return path==='/admin/field-tasks'?{items:[row],total:1}:row;
  assert.equal(path,'/admin/field-tasks/task/draft');assert.equal(method,'POST');
  saved.push(body.draft.actualAt);row.draft=body.draft;row.version++;return row;
 });
 try{
  await open(page);
  const input=page.getByLabel('实际交接时间（北京时间）',{exact:true});
  await expect(input).toHaveValue('2026-12-21T10:07:10',{timeout:1500});
  await expect(input).toHaveAttribute('step','1');
  await page.getByRole('button',{name:'填入当前北京时间'}).click();
  await expect(input).toHaveValue('2026-12-21T10:08:59');
  await input.fill('2026-12-21T10:07:11');
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await expect(page.getByText(/草稿已保存并回读/)).toBeVisible();
  assert.deepEqual(saved,['2026-12-21T02:07:11.000Z']);
  await expect(input).toHaveValue('2026-12-21T10:07:11');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }finally{await page.close();}
});
test('actual FIELD page distinguishes all four sides, uses server quote and never turns swap-return into final receipt',async()=>{
 const page=await browser.newPage({viewport:{width:390,height:844}}),rows=['DELIVERY','RETURN','SWAP_RETURN','SWAP_DELIVERY'].map((type,i)=>task(type,String(i)));
 await mock(page,(p,m)=>{assert.equal(m,'GET');return p==='/admin/field-tasks'?{items:rows,total:4}:rows.find(t=>p==='/admin/field-tasks/'+t.id);});
 try{await page.goto(origin+'/field.html');for(const label of ['初次交车','最终还车','换车归还','换车交付'])await expect(page.locator('.type-tag').filter({hasText:label})).toHaveCount(1);await page.locator('.task-card').nth(2).click();await expect(page.locator('.summary')).toContainText('quote-1');await expect(page.locator('.summary')).toContainText('换车归还');await expect(page.getByRole('heading',{name:'实际接收车辆',exact:true})).toHaveCount(0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.ok(await page.evaluate(()=>(window as any).fieldSetups>=2),'actual StrictMode setup repeats');await page.screenshot({path:fileURLToPath(new URL('../../../tmp/admin-field-batches-ui-baseline/ui-390.png',import.meta.url)),fullPage:true});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:fileURLToPath(new URL('../../../tmp/admin-field-batches-ui-baseline/ui-1440.png',import.meta.url)),fullPage:true});}finally{await page.close();}
});

test('same-session transient read freezes editing; 403/404 clear private detail and recovery reads current assignment',async()=>{
 for(const loss of [403,404]){const page=await browser.newPage();let fail=0,t=task();await mock(page,(p,m)=>{assert.equal(m,'GET');return p==='/admin/field-tasks'?{items:[t],total:1}:fail?failure(fail):t;});try{await open(page);fail=500;await page.getByRole('button',{name:'读取最新状态',exact:true}).click();await expect(page.getByLabel('实际交接地点')).toBeDisabled();await expect(page.getByText('当前私有材料.pdf',{exact:true})).toBeVisible();fail=loss;await page.getByRole('button',{name:'读取最新状态',exact:true}).click();await expect(page.getByText('当前私有材料.pdf',{exact:true})).toHaveCount(0);await expect(page.getByText('私有客户',{exact:false})).toHaveCount(0);fail=0;t={...t,quoteId:'quote-new',files:[],draft:{...t.draft,fileIds:[],place:'新现场'}};await page.getByRole('button',{name:'重新读取',exact:true}).click();await expect(page.getByLabel('实际交接地点')).toHaveValue('新现场');await expect(page.locator('.summary')).toContainText('quote-new');}finally{await page.close();}}
});

test('revoked current staff session clears task facts and returns to login',async()=>{
 const page=await browser.newPage();let revoked=false;await mock(page,p=>p==='/admin/field-tasks'?{items:[task()],total:1}:revoked?failure(403,'STAFF_SESSION_CHANGED'):task());try{await open(page);revoked=true;await page.getByRole('button',{name:'读取最新状态',exact:true}).click();await expect(page.getByRole('button',{name:'进入我的任务',exact:true})).toBeVisible();await expect(page.getByText('当前私有材料.pdf',{exact:true})).toHaveCount(0);}finally{await page.close();}
});

test('unknown publish freezes the original body/key, while acknowledged write with failed read retries GET only',async()=>{
 const page=await browser.newPage();let t:any=task(),failRead=false,posts:any[]=[];
 await mock(page,(p,m,b)=>{if(m==='GET'){if(p==='/admin/field-tasks')return{items:[t],total:1};if(failRead){failRead=false;return failure(500);}return t;}if(p.endsWith('/draft')){t={...t,version:t.version+1,draft:b.draft};return t;}if(p.endsWith('/publish')){posts.push(b);if(posts.length===1)return'abort';t={...t,version:t.version+1,canEdit:false,handover:{id:'published',status:'PUBLISHED',signatureStatus:'DRAFT',manifestHash:'hash',revision:0}};failRead=true;return t;}throw new Error(p);});
 try{await open(page);await page.getByRole('button',{name:'核对并发布',exact:true}).click();await page.getByLabel('我已在现场核对本单车辆、客户和全部材料，确认记录符合实际情况。').check();await page.getByRole('button',{name:'确认发布给客户',exact:true}).click();await expect(page.getByRole('button',{name:'返回编辑',exact:true})).toBeDisabled();await page.getByRole('button',{name:'按原请求重试',exact:true}).click();await expect(page.getByRole('button',{name:'重新读取结果',exact:true})).toBeVisible();assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);await page.getByRole('button',{name:'重新读取结果',exact:true}).click();await expect(page.locator('.summary')).toContainText('等待客户核对');assert.equal(posts.length,2);await expect(page.getByRole('button',{name:'确认发布给客户',exact:true})).toHaveCount(0);}finally{await page.close();}
});

test('a re-quoted same task resets old paper inputs, selected files and publish review',async()=>{
 const page=await browser.newPage();let t:any={...task(),canEdit:false,handover:{id:'h1',status:'CUSTOMER_CONFIRMED',signatureStatus:'DRAFT',revision:1},offlineReceipt:{archiveId:'archive',revision:2,versionId:'paper-1',version:1,status:'DRAFT',manifestMatches:true,printConfirmed:true,contractNumber:'CODE-1',files:[{id:'old-paper',name:'旧签字件.pdf'}]}};
 await mock(page,p=>p==='/admin/field-tasks'?{items:[t],total:1}:t);try{await page.goto(origin+'/field.html');await page.locator('.task-card').click();await page.getByLabel('纸质签署日期').fill('2026-10-30');t={...t,quoteId:'quote-2',version:8,handover:{...t.handover,id:'h2'},offlineReceipt:{...t.offlineReceipt,versionId:'paper-2',version:2,contractNumber:'CODE-2',files:[]}};await page.getByRole('button',{name:'读取最新状态',exact:true}).click();await expect(page.getByLabel('纸质签署日期')).toHaveValue('');await expect(page.getByLabel('纸质单编号')).toHaveValue('CODE-2');await expect(page.getByText('旧签字件.pdf',{exact:true})).toHaveCount(0);}finally{await page.close();}
});

test('paper upload retries exact bytes and key, blocks task navigation, then recovers acknowledged success by GET only',async()=>{
 const page=await browser.newPage();let t:any={...task(),canEdit:false,handover:{id:'h1',status:'CUSTOMER_CONFIRMED',signatureStatus:'DRAFT',revision:1},offlineReceipt:{archiveId:'archive',revision:2,versionId:'paper-1',version:1,status:'DRAFT',manifestMatches:true,printConfirmed:true,contractNumber:'CODE-1',files:[]}},failRead=false;const bodies:string[]=[];
 await mock(page,(p,m,b)=>{if(m==='GET'){if(p==='/admin/field-tasks')return{items:[t],total:1};if(failRead){failRead=false;return failure(500);}return t;}assert.equal(p,'/admin/field-tasks/task/offline-receipt/files');bodies.push(b);if(bodies.length===1)return'abort';t={...t,offlineReceipt:{...t.offlineReceipt,revision:3,files:[{id:'paper-file',name:'真实签字件.pdf',mimeType:'application/pdf',size:23,position:1}]}};failRead=true;return{id:'paper-file',revision:3};});
 try{await page.goto(origin+'/field.html');await page.locator('.task-card').click();await page.getByLabel('上传纸质交接单').setInputFiles({name:'真实签字件.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nfixed evidence')});await expect(page.getByRole('button',{name:'按原请求重试',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'读取最新状态',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'← 我的任务',exact:true})).toBeDisabled();await expect(page.getByLabel('上传纸质交接单')).toBeDisabled();await page.getByRole('button',{name:'按原请求重试',exact:true}).click();await expect(page.getByRole('button',{name:'重新读取结果',exact:true})).toBeVisible();assert.equal(bodies.length,2);const normalize=(body:string)=>body.replaceAll(body.slice(0,body.indexOf('\r\n')),'BOUNDARY');assert.equal(normalize(bodies[0]),normalize(bodies[1]));assert.match(bodies[0],/fixed evidence/);assert.match(bodies[0],/name="idempotencyKey"/);await page.getByRole('button',{name:'重新读取结果',exact:true}).click();await expect(page.getByText('真实签字件.pdf',{exact:true})).toBeVisible();assert.equal(bodies.length,2);}finally{await page.close();}
});

test('same-source version conflict preserves entered facts, but a new quote requires empty current server materials',async()=>{
 const page=await browser.newPage();let t:any=task(),conflict=true;
 await mock(page,(p,m,b)=>{if(m==='GET')return p==='/admin/field-tasks'?{items:[t],total:1}:t;if(p.endsWith('/draft')){if(conflict){conflict=false;t={...t,version:4};return failure(409,'VERSION_CONFLICT');}assert.equal(b.version,4);assert.equal(b.draft.place,'保留的现场输入');t={...t,version:5,draft:b.draft};return t;}throw new Error(p);});
 try{await open(page);await page.getByLabel('实际交接地点').fill('保留的现场输入');await page.getByRole('button',{name:'保存草稿',exact:true}).click();await expect(page.getByLabel('实际交接地点')).toHaveValue('保留的现场输入');await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeEnabled();await page.getByRole('button',{name:'保存草稿',exact:true}).click();await expect(page.getByText('草稿已保存并回读，可稍后继续。',{exact:true})).toBeVisible();t={...t,version:8,quoteId:'quote-2',draft:{...t.draft,place:'',fileIds:[]},files:[]};await page.getByRole('button',{name:'读取最新状态',exact:true}).click();await expect(page.getByLabel('实际交接地点')).toHaveValue('');await expect(page.getByText('当前私有材料.pdf',{exact:true})).toHaveCount(0);}finally{await page.close();}
});

test('an unreadable successful-status write response is still unknown and preserves its original publish command',async()=>{
 const page=await browser.newPage();let t:any=task();const posts:any[]=[];
 await mock(page,(p,m,b)=>{if(m==='GET')return p==='/admin/field-tasks'?{items:[t],total:1}:t;if(p.endsWith('/draft')){t={...t,version:4,draft:b.draft};return t;}if(p.endsWith('/publish')){posts.push(b);if(posts.length===1)return{status:200,contentType:'application/json',body:'{invalid'};t={...t,version:5,canEdit:false,handover:{id:'published',status:'PUBLISHED',signatureStatus:'DRAFT',revision:0}};return t;}throw new Error(p);});
 try{await open(page);await page.getByRole('button',{name:'核对并发布',exact:true}).click();await page.getByLabel('我已在现场核对本单车辆、客户和全部材料，确认记录符合实际情况。').check();await page.getByRole('button',{name:'确认发布给客户',exact:true}).click();await expect(page.getByRole('button',{name:'按原请求重试',exact:true})).toBeVisible();await page.getByRole('button',{name:'按原请求重试',exact:true}).click();await expect(page.locator('.summary')).toContainText('等待客户核对');assert.deepEqual(posts[0],posts[1]);assert.equal(posts.length,2);}finally{await page.close();}
});

test('late StrictMode setup response cannot restore private facts after the newer read lost assignment',async()=>{
 const page=await browser.newPage();let reads=0,release:(value:unknown)=>void=()=>{};const earlier=new Promise(resolve=>{release=resolve;});
 await mock(page,p=>{if(p==='/admin/field-tasks')return{items:[task()],total:1};reads++;return reads===1?earlier:failure(404,'NOT_FOUND');});
 try{await page.goto(origin+'/field.html');await page.locator('.task-card').click();await expect.poll(()=>reads).toBe(2);await expect(page.getByRole('button',{name:'重新读取',exact:true})).toBeVisible();release(task());await expect(page.getByRole('heading',{name:'现场记录',exact:true})).toHaveCount(0);await page.waitForTimeout(100);await expect(page.getByText('当前私有材料.pdf',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'重新读取',exact:true})).toBeVisible();}finally{release(task());await page.close();}
});

test('保单变化只允许原任务重新出具保单，交车事实不可编辑',async()=>{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const row:any={...task('DELIVERY'),canEdit:false,contractMode:'ELECTRONIC',vehicleAssignmentId:null,
   handover:{id:'facts',status:'CUSTOMER_CONFIRMED',revision:1,manifestHash:'a'.repeat(64),confirmationMode:'ONLINE_RECORD'},
   insuranceUpdate:{required:true,insuranceHash:'b'.repeat(64)}};
 const sent:any[]=[];
 await mock(page,(path,method,body)=>{
  if(method==='GET')return path==='/admin/field-tasks'?{items:[row],total:1}:row;
  sent.push({path,method,body});row.version++;delete row.insuranceUpdate;
  row.handover={...row.handover,id:'next',revision:2,status:'PUBLISHED'};return row;
 });
 try{
  await open(page);
  const issue=page.getByRole('button',{name:'更新保单并重新出具交接单'});
  await expect(issue).toBeVisible();await expect(page.getByRole('button',{name:'保存草稿'})).toHaveCount(0);
  page.once('dialog',d=>d.dismiss());await issue.click();assert.equal(sent.length,0);
  page.once('dialog',d=>d.accept());await issue.click();
  await expect(issue).toHaveCount(0);assert.equal(sent.length,1);
  assert.equal(sent[0].path,'/admin/field-tasks/task/refresh-insurance');
  assert.equal(sent[0].body.version,3);assert.equal(sent[0].body.checked,true);
  assert.equal(sent[0].body.insuranceHash,'b'.repeat(64));assert.equal(sent[0].body.manifestHash,'a'.repeat(64));
  assert.ok(!('draft' in sent[0].body));
 }finally{await page.close();}
});
