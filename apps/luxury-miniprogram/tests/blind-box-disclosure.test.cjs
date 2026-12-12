const test=require('node:test');
const assert=require('node:assert/strict');
const {disclosureView,createDisclosureApi}=require('../src/services/blind-box-disclosure');
const fingerprint='a'.repeat(64);
const raw={allocationId:'a1',orderId:'o1',drawId:'d1',vin:'TESTVIN',plate:'测试号牌',model:'测试车型',year:2020,condition:'车况已披露',
  lessorName:'测试出租方',scope:'仅用于本次配车',fingerprint,receiptAt:null,
  policies:[{id:'p',insurer:'测试保险',number:'001',start:'2026-01-01',end:'2027-01-01',terms:'见原件',coverage:[],
    files:[{id:'f1',name:'保单.pdf',mimeType:'application/pdf',sha256:fingerprint}]}]};
test('customer reads the specific allocation and policy attachments before acknowledging the displayed fingerprint',async()=>{
 const requests=[];
 const api=createDisclosureApi({apiBase:'https://test.invalid',storageKey:'luxury'},req=>{
   requests.push(req);
   req.success({statusCode:200,data:req.method==='POST'?{receiptAt:'2026-12-10T08:00:00Z'}:raw});
 },{getStorageSync:()=>({token:'sample',customer:{id:'c'},expiresAt:'2099-01-01'})});
 const view=await api.getAllocationDisclosure('o1','a1');
 assert.equal(view.policies[0].files[0].name,'保单.pdf');
 assert.equal(view.receiptText,'');
 assert.ok(await api.acknowledgeAllocationDisclosure('a1',view.fingerprint));
 assert.equal(requests[1].url,'https://test.invalid/api/customer/luxury/blind-box/allocations/a1/acknowledge-disclosure');
 assert.deepEqual(requests[1].data,{acknowledged:true,fingerprint});
});
test('mismatched order, VIN source, fingerprint or empty evidence cannot be displayed as received',()=>{
 for(const input of [{...raw,orderId:'o2'},{...raw,allocationId:'a2'},{...raw,vin:''},{...raw,fingerprint:'invalid'},
  {...raw,policies:[{...raw.policies[0],files:[]}]}])assert.throws(()=>disclosureView(input,'o1','a1'));
});
