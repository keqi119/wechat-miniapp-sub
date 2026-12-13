import assert from 'node:assert/strict';
import {join} from 'node:path';
import {expect,type Page} from '@playwright/test';

export function bankHistory(header:{revision:number;status:string;payableAmount:number}){
 const transfers:any[]=[];
 let paidFen=0,blocked=false,legacy=false;
 function balance(){
  const last=transfers.at(-1),state=last?.state;
  const inFlightFen=state&&!state.startsWith('CONFIRMED_')?last.amount:0;
  const phase=inFlightFen?['PAID','FAILED'].includes(state)?'IN_REVIEW':'IN_FLIGHT':
   paidFen===header.payableAmount?'PAID':paidFen?'PARTIAL':'UNPAID';
  const totalFen=header.payableAmount,unpaidFen=totalFen-paidFen;
  return {phase,totalFen,paidFen,unpaidFen,inFlightFen,currentState:state,
   lines:[{lineId:'line',paidFen,unpaidFen,totalFen,dueOn:last?'2026-12-10':null,dueBasis:last?'合同约定':null}]};
 }
 function apply(path:string,body:any){
  assert.equal(body.revision,header.revision);
  assert.ok(body.idempotencyKey);
  if(path.endsWith('/requests')){
   const id='request-'+(transfers.length+1);
   transfers.push({id,version:transfers.length+1,request:{...body,evidence:[{adminId:'operator'}]},
    recordedBy:'operator',state:'REQUESTED',amount:body.allocations[0].amountFen,events:[]});
   header.status='PAYMENT_RECORDED';
  }else{
   const latest=transfers.at(-1);
   assert.ok(path.includes('/'+latest.id+'/'));
   const checking=path.endsWith('/reconcile'),seq=latest.events.length+1;
   if(checking)assert.equal(body.observationId,latest.events.at(-1).id);
   latest.state=checking?body.decision==='REJECT'?'RETURNED':'CONFIRMED_'+latest.state:body.outcome;
   latest.events.push({id:'event-'+seq,seq,recordedBy:checking?'reviewer':'operator',kind:latest.state,
    payload:checking?body:{...body,evidence:[{adminId:'operator'}]}});
   if(latest.state==='CONFIRMED_PAID')paidFen+=latest.amount;
   if(latest.state.startsWith('CONFIRMED_'))header.status=paidFen===header.payableAmount?'PAID':'APPROVED';
  }
  header.revision++;
 }
 return {apply,summary:()=>!legacy&&header.revision>=3?{paymentProgress:balance()}:{},
  detail:()=>legacy?{legacyPayment:true}:header.revision>=3?{balance:balance(),transfers}:{},
  feedback:()=>blocked?[{id:'dispute',status:'OPEN',message:'合成异议'}]:[],
  block:(v:boolean)=>{blocked=v;},legacy:()=>{legacy=true;}};
}

export async function exerciseTransfer(page:Page,bank:ReturnType<typeof bankHistory>,out:string,width:number,
 writes:any[],fit:()=>Promise<void>,upload:(n:number)=>Promise<void>){
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 const click=async(name:string)=>button(name).click();
 const field=(label:string)=>page.getByLabel(label,{exact:true});
 const sheet=page.locator('.c04-statement');
 const visit=async(role:string)=>{
  const target='http://localhost/?as='+role+'#partner-settlements?ownerId=owner&record=c04-demo&view=details';
  if(page.url()===target)await page.reload();else await page.goto(target);
  await expect(sheet).toContainText('月度对账单');
 };
 bank.block(true);await visit('operator');
 await expect(button('登记付款申请')).toHaveCount(0);
 bank.block(false);await visit('operator');
 await click('登记付款申请');
 await field('付款申请人').fill('模拟财务甲');await field('申请时间（北京时间）').fill('2026-12-03T11:26:20');
 await field('付款渠道').fill('模拟银行');await field('渠道交易标识').fill('TX-SAMPLE-01');
 await field('对应车辆').selectOption('line');await field('本次付款（元）').fill('25000.01');
 await field('约定付款日').fill('2026-12-10');await field('到期日依据').fill('合同约定');await upload(3);
 await click('保存付款申请');await expect(page.getByText(/超过.*待付余额/).first()).toBeVisible();assert.equal(writes.length,4);
 await field('本次付款（元）').fill('10000');await fit();
 await expect(page.getByText(/超过.*待付余额/)).toHaveCount(0);
 const estimate=page.locator('.c04-total-preview');
 await expect(estimate).toContainText('¥10,000.00');await expect(estimate).toContainText('¥15,000.00');
 await page.locator('form:visible').filter({has:field('付款申请人')}).screenshot({path:join(out,'transfer-request-'+width+'.png')});
 await click('保存付款申请');await expect(sheet).toContainText('已登记付款申请');
 const request=writes.at(-1);
 assert.equal(request.path,'/c04-demo/payments/requests');
 assert.equal(request.body.requestedAt,'2026-12-03T11:26:20+08:00');
 assert.deepEqual(request.body.allocations,[{lineId:'line',amountFen:1000000,dueOn:'2026-12-10',dueBasis:'合同约定'}]);
 await expect(button('登记付款申请')).toHaveCount(0);
 const query=async(outcome:string,n:number)=>{
  await click('登记银行回查');
  await field('查询时间（北京时间）').fill('2026-12-03T12:30');
  await field('查询编号').fill('Q-0'+n);await field('情况说明').fill('核验银行原始凭证');
  await field('银行结果').selectOption('PAID');
  await field('实付时间（北京时间）').fill('2026-12-03T11:40');await field('银行回单号').fill('BANK-01');
  await field('回单金额（元）').fill('10000.00');await field('银行结果').selectOption(outcome);
  if(outcome!=='PAID')await expect(field('实付时间（北京时间）')).toHaveCount(0);
  await upload(n);await fit();await click('保存回查结果');
  await expect(sheet).toContainText(outcome==='PAID'?'付款凭证待复核':'付款结果待查询');
  const q=writes.at(-1);
  assert.equal(q.path,'/c04-demo/payments/request-1/results');
  assert.equal(q.body.outcome,outcome);
  assert.equal(q.body.queriedAt,'2026-12-03T12:30:00+08:00');
  if(outcome==='PAID'){assert.equal(q.body.amountFen,1000000);assert.equal(q.body.receipt,'BANK-01');}
  else for(const key of ['amountFen','receipt','paidAt'])assert.equal(q.body[key],undefined);
 };
 await query('UNKNOWN',4);
 await expect(button('登记付款申请')).toHaveCount(0);await expect(button('独立复核回查')).toHaveCount(0);
 await expect(sheet).toContainText('¥10,000.00');await expect(sheet).toContainText('¥25,000.00');
 await query('PAID',5);await expect(button('独立复核回查')).toHaveCount(0);
 await visit('reviewer');await fit();
 await page.locator('.c04-trace').screenshot({path:join(out,'transfer-review-'+width+'.png')});
 await click('独立复核回查');await field('审核结论').selectOption('APPROVE');await field('核对说明').fill('模拟独立核对');
 await click('提交核对结果');await expect(sheet).toContainText('部分已付');
 assert.equal(writes.at(-1).path,'/c04-demo/payments/request-1/reconcile');assert.equal(writes.at(-1).body.observationId,'event-2');
 await expect(sheet.locator('.c04-totals')).toContainText('¥15,000.00');
 await expect(sheet.locator('.c04-totals')).toContainText('¥10,000.00');
 await expect(button('登记线下实付')).toHaveCount(0);await expect(button('登记付款申请')).toBeVisible();
 await expect(page.locator('.c04-paper')).toContainText('¥15,000.00');
 assert.doesNotMatch(await page.locator('.c04-paper').textContent()||'',/TX-SAMPLE|BANK-01|原始凭证|0000000000001234/);
 await page.setViewportSize({width,height:3480});await fit();
 await page.locator('.c04-statement').evaluate(el=>el.scrollIntoView({block:'start'}));
 await sheet.screenshot({path:join(out,'transfer-partial-'+width+'.png')});
 await expect(sheet).not.toContainText('付款凭证待复核');
 await visit('reader');await expect(button('登记付款申请')).toHaveCount(0);
 await expect(sheet).toContainText('部分已付');assert.doesNotMatch(await sheet.innerText(),/TX-SAMPLE|BANK-01|Q-05/);
 bank.legacy();await visit('operator');await expect(button('登记线下实付')).toBeVisible();
 await expect(button('登记付款申请')).toHaveCount(0);
 assert.equal(writes.length,8);
}
