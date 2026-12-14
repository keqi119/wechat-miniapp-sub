import {expect,type Locator,type Page} from '@playwright/test';
const common={agreementNumber:'C03-SH-2026-018',agreementVersion:'02',statementDay:5,plateNumber:'沪·示例01',postedMonth:'2026-11',rateBps:7800};
const period={from:'2026-11-03T02:00:00.000Z',to:'2026-11-06T02:00:00.000Z'};
const fixed={kind:'FIXED',agreementNumber:'C02-SH-2026-006',agreementVersion:'01',statementDay:5,plateNumber:'沪·示例02',month:'2026-11',
 monthlyAmountFen:3000000,daysInMonth:30,payableMs:25*86400000,suspendedMs:4*86400000,reviewMs:86400000,vacantMs:5*86400000,reviewCeilingFen:100000};
function entry(id:string,explanation:string,payableAmount:number,summary:any,paidFen=0,offsetFen=0){
 const balance={paidFen,offsetFen,unpaidFen:payableAmount-paidFen-offsetFen,dueOn:paidFen?'2026-12-08':null};
 return {id,explanation,payableAmount,summary:{...summary,...(payableAmount<0?{}:{balance})}};
}
const extra={...common,periods:[period],kind:'DESIGNATION',basisFen:299700};
const designation=entry('designate','沪·示例01 · 指定换用',233766,extra,180000,37922);
const retention=entry('retain','沪·示例03 · 原车留用',6494,{...common,kind:'RETENTION',plateNumber:'沪·示例03',
 agreementNumber:'C03-SH-2026-021',basisFen:8325,minutes:120,
 periods:[{from:'2026-11-16T15:00:00.000Z',to:'2026-11-16T17:00:00.000Z'}]});
const first=entry('first','沪·示例01 · 基础月租',2340000,{...common,kind:'BASE',serviceMonth:1,basisFen:3000000,periods:[
 {from:'2026-10-01T02:00:00.000Z',to:'2026-10-11T02:00:00.000Z',basisFen:1000000,partnerFen:780000},
 {from:'2026-11-02T07:30:00.000Z',to:'2026-11-22T07:30:00.000Z',basisFen:2000000,partnerFen:1560000}]},1000000);
const change=entry('change','沪·示例01 · 指定租金调整',-77922,{...extra,kind:'DESIGNATION_ADJUSTMENT',basisFen:199800,
 previousBasisFen:299700,updatedBasisFen:199800,previousFen:233766,updatedFen:155844,sequence:1});
const keep=entry('fixed','沪·示例02 · 固定保底',2500000,fixed,1000000);
const amended=entry('amended','沪·示例02 · 固定保底更正',-20000,{...fixed,kind:'FIXED_ADJUSTMENT',sequence:2,previousFen:2520000,updatedFen:2500000});
function sheet(id:string,explanation:string,lines:any[]){
 const sum=(key:string)=>lines.reduce((n,l)=>n+l.summary.balance[key],0);
 const payableAmount=lines.reduce((n,l)=>n+l.payableAmount,0);
 const row={id,periodStart:payableAmount<0?'2026-12-01T00:00:00.000Z':'2026-11-01T00:00:00.000Z',
  periodEnd:payableAmount<0?'2027-01-01T00:00:00.000Z':'2026-12-01T00:00:00.000Z',payableAmount,explanation,lines};
 if(payableAmount<0)return {...row,status:'RECOVERED',recoveryProgress:{phase:'RECOVERED',returnedFen:id==='adjust'?40000:-payableAmount,offsetFen:id==='adjust'?37922:0,outstandingFen:0,reviewFen:0}};
 return {...row,status:'APPROVED',paymentProgress:{phase:'PARTIAL',currentState:'CONFIRMED_PAID',paidFen:sum('paidFen'),unpaidFen:sum('unpaidFen'),
  offsetFen:sum('offsetFen'),inFlightFen:0},account:{accountName:'示例合作商',bankName:'示例银行',accountNumber:'**********1234'}};
}
const ride={from:period.from,to:'2026-11-08T02:00:00.000Z'};
const primary={...common,periods:[ride],kind:'SCENE',scheduled:period,days:3,chargedDays:3,dailyUpgradeFen:200000,
 basisFen:600000,reductionFen:0};
const extension={...primary,kind:'EXTENSION',scheduled:{from:period.to,to:ride.to},days:2,chargedDays:2,basisFen:400000};
const repriced={...primary,scheduled:{from:period.from,to:'2026-11-10T02:00:00.000Z'},days:7,reductionFen:800000,
 periods:[{from:period.from,to:'2026-11-05T02:00:00.000Z'}]};
export const examples=[
 sheet('base','基础月租分成 · 1 项',[first]),
 sheet('extra','附加租金分成 · 2 项',[designation,retention]),
 sheet('adjust','指定租金调整 · 第 1 次',[change]),
 sheet('fixed','固定保底 · 1 项',[keep]),
 sheet('amended','固定保底更正 · 第 2 次',[amended]),
 sheet('scene','主驾场景补差分成 · 2 项',[entry('out','原预约',468000,primary,200000),entry('more','签约延期',312000,extension)]),
 sheet('early','主驾场景补差分成 · 1 项',[entry('early','提前还车',468000,repriced,100000)])
];
export async function verifyDetails(page:Page,list:Locator,out:string,width:number){
 const detail=list.locator('.partner-settlement-detail'),cars=detail.locator('.c04-vehicle');
 async function capture(key:string,copy:string[]){
  for(const word of copy)await expect(detail).toContainText(word);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  expect(await detail.evaluate(node=>Array.from(node.querySelectorAll('summary,dd,.c04-amount')).every(e=>e.scrollWidth<=e.clientWidth+1))).toBeTruthy();
  await list.locator('.c04-item:has(>button[aria-expanded=true])').screenshot({path:out+'rent-'+key+'-'+width+'.png',animations:'disabled'});
 }
 const show=async(i:number)=>{
  const item=list.locator('.c04-item>button').nth(i);
  await expect(item).toContainText(examples[i].explanation);await item.click();await expect(cars.first()).toBeVisible();};
 await show(0);
 await capture('base',['基础月租','原签比例','78%','第 1 服务月','2026-10-01 10:00','2026-11-02 15:30','7,800.00','15,600.00','2026-12-08']);
 await cars.locator('summary').click();await expect(detail.getByText('原签比例')).not.toBeVisible();
 await cars.locator('summary').focus();await page.keyboard.press('Enter');await expect(detail.getByText('原签比例')).toBeVisible();
 await show(1);await expect(cars).toHaveCount(2);
 for(const header of await cars.locator('summary').all())await header.click();
 await capture('extra',['指定换用','原车留用','2,997.00','120 分钟','2026-11-16 23:00','2026-11-17 01:00','83.25','64.94','379.22','158.44']);
 await show(2);await expect(list.locator('.c04-item>button[aria-expanded=true]')).toContainText('2026-12-01 至 2026-12-31');
 await capture('adjust',['原收款月','2026-11','调整前','调整后','2,337.66','1,558.44','2,997.00','1,998.00','779.22']);
 await show(3);await capture('fixed',['月保底','30,000.00','应计时长','25 天','其中可供空置','5 天','待核上限','1,000.00']);
 await show(5);await expect(cars).toHaveCount(2);
 for(const header of await cars.locator('summary').all())await header.click();
 await capture('scene',['原预约补差','签约延期补差','78%','4,680.00','3,120.00','3 天','2 天','11-08 10:00','11-06 10:00','服务费和运输费']);
 await show(6);await capture('early',['原订天数','7 天','核定天数','3 天','8,000.00','4,680.00','11-05 10:00','11-10 10:00']);
 await show(4);await capture('amended',['调整前','调整后','25,200.00','25,000.00','第 2 次']);
}
