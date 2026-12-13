import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cooperationContentHash,electronicCooperationMissingFields} from '../src/electronic-documents/cooperation';
import {simpleCooperationSnapshot} from '../src/electronic-documents/simple-cooperation-document';
import {luxuryTermsInput,freezeLuxuryTerms,luxuryRegistrationLines,readLuxuryTerms,vehicleTermFor,checkLuxuryVehicles} from '../src/partners/luxury-terms';

const files=['C01','C02','C03'].map((fileId,i)=>({fileId,sha256:String(i+1).repeat(64),size:123,mimeType:'application/pdf',name:fileId+'.pdf'}));
const stock=['A','B'].map((id,i)=>({id,vin:'DEMA000000000000'+String(i+1),plateNumber:'示例'+id,brand:'示例厂',model:'车型'+id,year:2018+i}));
const common={version:'v2',startsAt:'2026-12-01T00:00:00+08:00',endsAt:'2027-01-01T00:00:00+08:00',
 taxBasis:'含税，按原约定执行',invoiceTerms:'按约定开票',statementDay:5,paymentTerms:'双方确认后五个工作日内'};
const fixed={...common,vehicleId:'A',mode:'FIXED_RENT',number:'A02',fileId:'C02',monthlyAmountFen:3000000,partialDay:'ELAPSED_TIME',suspensionTerms:'供方责任按实际时段扣除，其他情形按约定复核'};
const share={...common,vehicleId:'B',mode:'REVENUE_SHARE',number:'B03',fileId:'C03',partnerRateBps:7500,
 partialReceipt:'SOURCE_LINE',rounding:'LARGEST_REMAINDER',sceneDifference:'EXCLUDE',excessMileage:'ACTUAL_VIN'};
const input={schema:'LUXURY_COOPERATION_R4',frameworkVersion:'v1',frameworkFileId:'C01',vehicles:[share,fixed]};
const frame={vehicleIds:['A','B'],partnerRateBps:null,validFrom:'2026-12-01',validUntil:'2026-12-31',referenceNumber:'FRAME-01'};
const make=(terms:any=input,vehicles=stock,master:any=frame)=>{
 const luxury=freezeLuxuryTerms(luxuryTermsInput.parse(terms),master,files,vehicles);
 const v:any={...master,executionMode:'ELECTRONIC',title:'示例协议',notes:'',id:'version',agreementId:'contract',ownerId:'supplier',electronicTerms:{schema:'NINDA_SIMPLE_COOPERATION_V1',kind:'COOPERATION',replacements:[],sourceFiles:files,luxury}};
 v.contentHash=cooperationContentHash(v);return v;
};

import {assertLuxuryPeriods,assertLegacyReplacement,readSignedWindow} from '../src/partners/luxury-periods';

test('签署前及归档生效时阻止跨合作商重叠，退出或首尾相接后可另立新约',async()=>{
 const current=make(),other=make({...input,vehicles:[{...share,vehicleId:'A'}]},[stock[0]],{...frame,vehicleIds:['A']});
 Object.assign(other,{id:'previous',agreementId:'old-agreement',ownerId:'other',status:'ACTIVE'});
 const exits:any[]=[];
 const tx:any={partnerAgreementVersion:{findMany:async()=>[other],findUnique:async()=>other},partnerCooperationExit:{findMany:async()=>exits}};
 await assert.rejects(assertLuxuryPeriods(tx,current),(e:any)=>e.getResponse().error.code==='LUXURY_TERM_OVERLAP');
 for(const status of ['ACTIVE','SIGNED']){
  other.status=status;await assert.rejects(assertLuxuryPeriods(tx,current));
 }
 const adjoining=make({...input,vehicles:[{...fixed,startsAt:'2027-01-01T00:00:00+08:00',endsAt:'2027-02-01T00:00:00+08:00'}]},[stock[0]],
  {...frame,vehicleIds:['A'],validFrom:'2027-01-01',validUntil:'2027-01-31'});
 await assertLuxuryPeriods(tx,adjoining);
 other.status='ACTIVE';
 exits.push({agreementVersionId:'previous',agreementId:'old-agreement',ownerId:'other',vehicleId:'B',releasedAt:new Date(fixed.startsAt)});
 await assert.rejects(assertLuxuryPeriods(tx,current));
 exits.push({...exits[0],vehicleId:'A',releasedAt:new Date(Date.parse(fixed.startsAt)+1)});
 await assert.rejects(assertLuxuryPeriods(tx,current));
 exits[1].releasedAt=new Date(fixed.startsAt);
 await assertLuxuryPeriods(tx,current);
 const slot={vehicleId:'A',ownerId:'other',agreementVersionId:other.id,agreementId:other.agreementId};
 await assert.rejects(assertLegacyReplacement(tx,slot,new Date(fixed.startsAt)));
 await assertLegacyReplacement(tx,{...slot,releasedAt:new Date(fixed.startsAt)},new Date(fixed.startsAt));
 await assertLegacyReplacement(tx,slot,new Date(fixed.endsAt));
});
test('同一 VIN 改挂其他档案不能重叠，完整归档及实际退出限定历史窗口',async()=>{
 const previous=make(),moved=make({...input,vehicles:[{...fixed,vehicleId:'other-id'}]},[{...stock[0],id:'other-id'}],{...frame,vehicleIds:['other-id']});
 previous.status='ACTIVE';moved.id='next';
 const tx:any={partnerAgreementVersion:{findMany:async()=>[previous]},partnerCooperationExit:{findMany:async()=>[]}};
 await assert.rejects(assertLuxuryPeriods(tx,moved));
 const archive=new Date(Date.parse(fixed.startsAt)+3456),release=new Date(Date.parse(fixed.endsAt)-8765);
 const proof={taskId:'task',archiveVersionId:'archive',businessHash:previous.contentHash,status:'ARCHIVED',kind:'COOPERATION',archivedAt:archive.toISOString(),finalFile:{id:'signed',sha256:'4'.repeat(64)}};
 const exit={agreementVersionId:previous.id,agreementId:previous.agreementId,ownerId:previous.ownerId,vehicleId:null,releasedAt:release};
 const period=readSignedWindow(previous,'A',proof,[exit])!;
 assert.equal(period.startsAt.getTime(),archive.getTime());assert.equal(period.endsAt.getTime(),release.getTime());
 assert.equal(period.term.mode,'FIXED_RENT');assert.equal(period.signedSha256,proof.finalFile.sha256);
 assert.equal(readSignedWindow(previous,'A',proof,[{...exit,releasedAt:archive}]),null);
 assert.throws(()=>readSignedWindow(previous,'A',{...proof,businessHash:'wrong'},[]));
 assert.throws(()=>readSignedWindow(previous,'A',null,[]));
});

import {SimpleAgreementService} from '../src/partners/simple-agreements';
test('运营核对替换时只批量读取关联信息，不逐车重复读取相同主体和文件',async()=>{
 const actor={id:'u',role:'OPERATIONS' as const,authVersion:1};
 const owner={id:'o',subjectType:'INDIVIDUAL'},other={id:'p',name:'原合作商'};
 const keys=Array.from({length:140},(_,i)=>'car-'+i);
 const assignments=keys.map((vehicleId,index)=>({vehicleId,revision:1,ownerId:other.id,agreementId:'a',agreementVersionId:'v',releasedAt:index?null:new Date()}));
 let reads=0,bulk=0;
 function rows(row:any){
  return {
   findMany:async({where}:any)=>{if(where.id?.in?.includes(row.id)){bulk++;return [row];}return [];},
   findUnique:async({where}:any)=>{reads++;return where.id===owner.id?owner:row;},
  };
 }
 const db:any={
  adminUser:{findUnique:async()=>({...actor,active:true})},
  vehicleOwner:rows(other),partnerAgreement:rows({id:'a',ownerId:'p',status:'ACTIVE',currentVersionId:'v'}),
  partnerAgreementVersion:rows({id:'v',agreementId:'a',ownerId:'p',title:'合成',status:'ACTIVE',vehicleIds:keys}),
  partnerAgreementVehicle:{findMany:async(q:any)=>q?[]:assignments},
  ownerVehicle:{findMany:async()=>[]},
 };
 const detail=await new SimpleAgreementService().detail(db,actor,owner.id);
 assert.equal(detail.vehicleAssignments.length,140);assert.equal(detail.vehicleAssignments[0].active,false);
 assert.equal(detail.vehicleAssignments[139].ownerName,other.name);assert.equal(detail.vehicleAssignments[139].active,true);
 assert.equal(reads,2,'ownerRecord checks detail and agreement access independently');assert.equal(bulk,3);
});

test('逐车选择，框架与交易原件摘要、实际VIN及年款进入不可混用的签署快照',()=>{
 const version=make(),t=readLuxuryTerms(version)!;
 assert.deepEqual(electronicCooperationMissingFields(version),[]);
 assert.equal(t.frameworkSha256,files[0].sha256);assert.equal(t.vehicles[0].vin,stock[0].vin);
 assert.equal(t.vehicles[1].year,2019);assert.equal(t.vehicles[1].sha256,files[2].sha256);
 assert.deepEqual((simpleCooperationSnapshot(version) as any).luxury,t);
 const text=luxuryRegistrationLines(t).join(' ');
 assert.equal(text.includes('车辆 ID'),false);
 assert.equal(text.split('SHA-256').length-1,3);
 for(const expected of ['C01','C02','C03','30000.00','75.00%',stock[1].vin,'2019','按约定开票','供方责任','原费用行'])assert.ok(text.includes(expected),expected);
 assert.equal(version.contentHash,make({...input,vehicles:[fixed,share]}).contentHash);
 assert.notEqual(version.contentHash,make({...input,vehicles:[{...fixed,monthlyAmountFen:3000001},share]}).contentHash);
});

test('无约定不默认，保底和分成互斥，0% 须显式且仍为分成',()=>{
 const zero=make({...input,vehicles:[fixed,{...share,partnerRateBps:0}]});
 assert.equal(readLuxuryTerms(zero)!.vehicles[1].mode,'REVENUE_SHARE');
 for(const row of [{...fixed,monthlyAmountFen:0},{...fixed,monthlyAmountFen:1.2},{...fixed,partnerRateBps:0},
  {...share,monthlyAmountFen:123},{...share,partnerRateBps:10001},{...fixed,partialDay:undefined},{...share,rounding:undefined},
  {...share,sceneDifference:undefined},{...fixed,startsAt:'2026-12-01'},{...fixed,endsAt:fixed.startsAt},
  {...fixed,endsAt:'2027-01-01T00:00:01+08:00'},{...share,fileId:'other'}]){
  assert.throws(()=>make({...input,vehicles:row.mode==='FIXED_RENT'?[row,share]:[fixed,row]}));
 }
 for(const vehicles of [[share],[share,share],[fixed,{...share,vehicleId:'C'}]])assert.throws(()=>make({...input,vehicles}));
 assert.throws(()=>make(input,stock,{...frame,partnerRateBps:0}));
 assert.throws(()=>make(input,stock.map(v=>({...v,vin:stock[0].vin}))));
 assert.throws(()=>make(input,stock.map(v=>({...v,vin:''}))));
});
test('同一车型的两车单独校验，起点包含、终点不含，日期查询须覆盖末日',()=>{
 const version=make();
 assert.equal(vehicleTermFor(version,stock[0],{startDate:'2026-12-01',endDate:'2026-12-31'})?.mode,'FIXED_RENT');
 assert.equal(vehicleTermFor(version,stock[1],{startDate:'2026-12-01',endDate:'2027-01-01'}),null);
 const short=make({...input,vehicles:[{...fixed,startsAt:'2026-12-01T15:04:00+08:00'},share]});
 assert.equal(vehicleTermFor(short,stock[0],{startDate:'2026-12-01',endDate:'2026-12-31'}),null);
 assert.equal(vehicleTermFor(short,stock[0],{startsAt:new Date('2026-12-01T15:04:00+08:00'),endsAt:new Date(fixed.endsAt)})?.mode,'FIXED_RENT');
 assert.equal(vehicleTermFor(short,stock[0],{startsAt:new Date(fixed.endsAt),endsAt:new Date(fixed.endsAt)}),null);
 const wrong={...stock[0],vin:stock[1].vin};
 assert.equal(vehicleTermFor(version,wrong,{startDate:'2026-12-02',endDate:'2026-12-31'}),null);
 assert.throws(()=>checkLuxuryVehicles(readLuxuryTerms(version)!,[wrong,stock[1]]));
 assert.throws(()=>checkLuxuryVehicles(readLuxuryTerms(version)!,[stock[0],{...stock[1],year:2022}]));
});
test('老协议不补造逐车约定，缺少或改写原件及车辆不能通过签署核对',()=>{
 const v=make();delete v.electronicTerms.luxury;
 assert.equal(readLuxuryTerms(v),null);
 assert.deepEqual(electronicCooperationMissingFields(v),['partnerRateBps']);
 v.partnerRateBps=0;
 assert.deepEqual(electronicCooperationMissingFields(v),[]);
 assert.equal('luxury' in simpleCooperationSnapshot(v),false);
 for(const alter of [(w:any)=>w.electronicTerms.sourceFiles=[],(w:any)=>w.electronicTerms.sourceFiles[1]={...w.electronicTerms.sourceFiles[1],sha256:'a'.repeat(64)},(w:any)=>w.electronicTerms.luxury.vehicles.pop(),(w:any)=>w.electronicTerms.template={id:'other'},(w:any)=>w.electronicTerms.luxury=null]){
  const w=structuredClone(make());alter(w);assert.throws(()=>readLuxuryTerms(w));
 }
});
