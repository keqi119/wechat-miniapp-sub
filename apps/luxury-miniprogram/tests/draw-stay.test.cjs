const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createBlindBoxAllocationApi}=require('../src/services/blind-box-allocations');
const start=Date.parse('2027-03-01T19:35:19.250+08:00'),h=3600000;
const row={state:'AVAILABLE',sourceHash:'0'.repeat(64),enabled:true,actions:['REQUEST'],dailyFen:99900,revision:0,
 asOf:start-h,startsAt:start,through:start+45*24*h,requestThrough:start+45*24*h,expiresAt:start+365*24*h,offerId:null,endsAt:null};
const root=path.join(__dirname,'../src/exchange/stay');
test('R5 stay uses an exact original deadline and a minute-rated supplement with no service fee or three-day minimum',()=>{
 const {stayView,choose}=require('../src/exchange/stay/model');
 const first=stayView(row);
 assert.equal(first.startText,'2027.03.01 19:35:19.250');
 const two=choose(first,'span','2');
 assert.equal(two.selected,start+2*h);assert.equal(two.total,'83.25');
 const twelve=choose(two,'span','12');
 assert.equal(twelve.total,'499.50');
 const date=choose(twelve,'date','2027-04-01');
 assert.equal(date.date,'2027-04-01');
 const custom=choose(date,'time','09:00');
 assert.equal(custom.selected,Date.parse('2027-04-01T09:00:00+08:00'));
 assert.throws(()=>choose(custom,'date','2027-06-01'));
 assert.throws(()=>choose(two,'time','19:35'));
 assert.throws(()=>stayView({...row,requestThrough:row.expiresAt+1000}));
 assert.throws(()=>stayView({...row,dailyFen:199900}));
 assert.throws(()=>stayView({...row,state:'REQUESTED',actions:['OFFER']}));
 const short=stayView({...row,requestThrough:start+h/2});
 assert.equal(short.selected,start+h/2);
 assert.equal(short.total,'20.81');
 assert.throws(()=>choose(short,'span','2'));
});
test('R5 stay only sends the chosen end and the approved customer fields',async()=>{
 const sent=[];
 const api=createBlindBoxAllocationApi({apiBase:'https://test.invalid',storageKey:'luxury'},req=>{
  sent.push({method:req.method,url:req.url,data:req.data});req.success({statusCode:200,data:row});
 },{getStorageSync:()=>({token:'test',customer:{id:'tester'},expiresAt:'2099-01-01'})});
 const cmd={action:'REQUEST',sourceHash:row.sourceHash,idempotencyKey:'stay-0000',revision:0,endsAt:start+h};
 await api.drawStay('sample',{...cmd,customerId:'stray',estimatedFen:99});
 assert.equal(sent.length,1);
 assert.ok(JSON.stringify(sent).includes('orders/sample/flex-stay'));
 assert.doesNotMatch(JSON.stringify(sent),/customerId|estimatedFen/);
 await assert.rejects(api.drawStay('sample',{...cmd,action:'OFFER'}));
});

test('stay form separates pricing, requests, authorization and receipt and resets after account changes',async()=>{
 let page,owner='a',ack=false;
 const sent=[],nav=[];
 const service={blindBoxRequestOwner:()=>owner,drawStay:async(id,data)=>{
  if(!data)return row;sent.push(data);
  return {...row,revision:1,sourceHash:'1'.repeat(64),state:'REQUESTED',endsAt:data.endsAt,estimatedFen:8325,actions:['WITHDRAW']};
 }};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{
  Page:p=>page=p,require:id=>id.includes('services')?service:id.includes('utils')?{confirm:async()=>ack,go:v=>nav.push(v)}:require(path.join(root,id))
 });
 page.setData=fields=>Object.assign(page.data,fields);
 page.onLoad({orderId:'order'});await page.onShow();
 page.pick({currentTarget:{dataset:{key:'span',value:'2'}}});
 assert.equal(page.data.stay.total,'83.25');
 await page.submit();assert.equal(sent.length,0);ack=true;
 await Promise.all([page.submit(),page.submit()]);assert.equal(sent.length,1);
 assert.equal(sent[0].endsAt,start+2*h);assert.equal(sent[0].action,'REQUEST');
 assert.equal(page.data.stay.state,'REQUESTED');
 page.receipts();assert.deepEqual(nav,['/pages/blind-box-retention/index?orderId=order']);
 owner='b';page.receipts();await page.submit();
 assert.equal(sent.length,1);assert.equal(nav.length,1);
 assert.equal(page.data.stay,null);
});
