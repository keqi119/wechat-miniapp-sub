import assert from 'node:assert/strict';
import {expect,type Page} from '@playwright/test';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';

export async function checkDesignationAdjustment(page:Page,out:string,width:number,fit:()=>Promise<void>,original:any){
 const dir=join(out,'..','rent-adjustment');await mkdir(dir,{recursive:true});
 const line=original.lines[0],path='/api/admin/partner-settlements',adjId='C04-ADJ-01';
 const originalProofHash='a'.repeat(64),revision=6;
 original.status='PAID';original.revision=revision;
 Object.assign(original.c04,{status:'VERIFIED',adjustments:[],transfers:[],
  confirmation:{documentNumber:'C04-A-01',confirmedAt:'2026-12-09T02:00Z',recordedBy:'first',proofHash:originalProofHash,
   ownerSigner:'合成甲方',platformSigner:'合成乙方',ownerAuthority:'合成授权甲',platformAuthority:'合成授权乙',evidenceFileIds:[]},
  balance:{paidFen:233766,unpaidFen:0,phase:'PAID',lines:[{lineId:line.id,paidFen:233766,unpaidFen:0}]}});
 const result={state:'READY',successorId:null,revision,statementHash:original.c04.statementHash,sourceHash:'2'.repeat(64),
  period:'2026-12',originalLineId:line.id,previousFen:233766,updatedFen:155844,deltaFen:-77922,
  previousBasisFen:299700,updatedBasisFen:199800,basisDeltaFen:-99900,platformDeltaFen:-21978,
  serviceRefundFen:80000,transportRefundFen:0,documentNumber:'B07-02',occurredOn:'2026-12-10'};
 const adj={kind:'C03_DESIGNATION_V1',sequence:1,originalSettlementId:original.id,originalDocumentNumber:'C04-A-01',
  originalStatementHash:result.statementHash,originalRevision:revision,originalAmountFen:233766,originalProofHash,
  rootLineId:line.id,rootSettlementId:original.id,previousDecisionId:'B07-01',reason:'指定换用结算核减租金',...result};
 const item=structuredClone(line);
 Object.assign(item,{id:'line-2',category:'ADJUSTMENT',sourceType:'C03_ADJUSTMENT',payableAmount:-77922,
  sourceShareAmount:-99900,originalSettlementLineId:line.id});
 item.sourceSnapshot.adjustment=adj;
 const p=item.sourceSnapshot.preview;
 Object.assign(p.additional,{reductionFen:499500,basisFen:199800,partnerReductionFen:389610,partnerFen:155844,
  platformFen:43956,sourceHash:'9'.repeat(64)});
 Object.assign(p.decision,{id:'B07-02',decidedAt:'2026-12-10T05:00:00Z',proposalId:'PROPOSAL-2'});
 Object.assign(p.decision.lines[0],{refundFen:499500,costFen:199800});
 Object.assign(p.decision.lines[1],{refundFen:80000,costFen:0});
 p.decision.obligations.push({id:'REFUND-02',amountFen:179900,confirmedAt:p.decision.decidedAt,sourceHash:'4'.repeat(64)});
 const change={...original,id:adjId,revision:0,status:'DRAFT',explanation:'指定租金调整 第 1 次',periodStart:'2026-12-01',
  periodEnd:'2027-01-01',createdAt:'2026-12-11T01:00:00Z',payableAmount:-77922,lines:[item],
  c04:{status:'DRAFT',statementHash:'f'.repeat(64)}};
 let query:any={...result,originalLineId:'other'},writes=0;
 await page.route('**/admin/partner-settlements**',async route=>{
  const r=route.request(),url=new URL(r.url()),part=url.pathname.slice(path.length);
  if(part==='')return route.fulfill({json:writes?[change,original]:[original]});
  if(part==='/'+original.id)return route.fulfill({json:original});
  if(part==='/'+adjId)return route.fulfill({json:change});
  if(part==='/'+original.id+'/additional-adjustment'){
   if(r.method()==='GET'){
    assert.deepEqual(Object.fromEntries(url.searchParams),{lineId:line.id});return route.fulfill({json:query});
   }
   const {idempotencyKey,...data}=r.postDataJSON();assert.ok(idempotencyKey);
   assert.deepEqual(data,{revision,originalLineId:line.id,accountVersionId:'verified',sourceHash:result.sourceHash,statementHash:result.statementHash});
   writes++;original.c04.adjustments.push({...change,originalLineId:line.id});
   return route.fulfill({json:{id:adjId,status:'DRAFT',revision:0}});
  }
  if(part==='/'+adjId+'/submit'){change.status=change.c04.status='SUBMITTED';change.revision++;return route.fulfill({json:change});}
  return route.fallback();
 });
 const sheet=page.locator('.c04-statement'),paper=page.locator('.c04-paper');
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const open=(x='operator')=>page.goto('http://localhost/?as='+x+'#partner-settlements?ownerId=owner&record='+original.id+'&view=details');
 const preview=()=>click('核对后续调整'),label='编制调整单';
 const region=page.getByRole('region',{name:'指定租金调整试算'});
 await open();await preview();await expect(region.getByRole('alert')).toBeVisible();
 await expect(page.getByRole('button',{name:label})).toHaveCount(0);
 query={...result,state:'UNCHANGED',updatedFen:233766,deltaFen:0,updatedBasisFen:299700,basisDeltaFen:0,platformDeltaFen:0};
 await preview();await expect(region).toContainText('租金未变');await expect(page.getByRole('button',{name:label})).toHaveCount(0);
 query=result;await open('reader');await preview();await expect(region).toContainText('¥779.22');
 await expect(page.getByRole('button',{name:label})).toHaveCount(0);
 await open();await preview();await click(label);
 await page.getByLabel('已复核收款账户',{exact:true}).selectOption('verified');
 for(const s of ['¥2,337.66','¥1,558.44','¥779.22','¥219.78','¥800.00','¥999.00'])await expect(region).toContainText(s);
 await fit();await region.screenshot({path:join(dir,'review-'+width+'.png')});
 await click('生成调整草稿');await page.getByRole('link',{name:'打开调整草稿'}).click();
 await expect(sheet).toContainText('指定租金调整单');await expect(sheet).not.toContainText('固定保底');
 await click('提交结算复核');await click('提交待对账');await expect(sheet).toContainText('待双方确认');
 await fit();await sheet.screenshot({path:join(dir,'sheet-'+width+'.png')});
 await sheet.getByText('核对原单与本次依据').click();await fit();
 for(const s of ['B07-01','B07-02','BILL-D-pilot','C04-A-01','¥779.22','¥219.78','¥800.00','¥999.00',result.statementHash,originalProofHash]){
  await expect(sheet).toContainText(s);await expect(paper).toContainText(s);
 }
 await expect(paper).not.toContainText('0000000000001234');
 if(width===1440){
  await page.emulateMedia({media:'print'});await page.locator('body').evaluate(e=>e.classList.add('c04-printing'));
  await expect(paper).toBeVisible();
  await page.pdf({path:join(dir,'C04-adjust-synthetic.pdf'),format:'A4',margin:{top:'14mm',left:'16mm',right:'16mm',bottom:'14mm'}});
  await page.emulateMedia({media:'screen'});
 }
 await sheet.getByRole('link',{name:'查看上次单据'}).click();
 await expect(sheet).toContainText('查看后续调整');await fit();
 await expect(page.getByRole('button',{name:'核对后续调整'})).toHaveCount(0);assert.equal(writes,1);
}
