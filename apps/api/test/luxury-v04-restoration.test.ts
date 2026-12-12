import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateScenarioException} from '../src/luxury-scenarios/exception-policy';
import {calculateRemedyTimeline} from '../src/luxury-scenarios/exception-timeline';
import {restorationDeadline,validateHolidayCalendar} from '../src/luxury-scenarios/restoration-policy';
import {parseSchedulingSource,frozenRestorationCalendar,requireRestorationCalendar} from '../src/luxury-scenarios/scheduling-policy';
import {buildMainCarSnapshot,assertMainCarSnapshot} from '../src/luxury-maincar/policy';
import {luxuryCommercialRevision,isCurrentLuxuryCommercialPolicy,legacySegmentedCommercialPolicy,mainCarSigningKind} from '../src/luxury-maincar/segmented-policy';
import {readSceneTemplate,currentSegmentedSceneTemplateType} from '../src/luxury-scenarios/scene-template';
import {sceneBody} from '../src/luxury-scenarios/fulfillment-template';
import {hash} from '../src/common/data';
import {canonicalHash} from '../src/customers/types';

const D=86400000,T=Date.parse('2026-09-29T10:00:00+08:00');
const holidays={policyVersion:'STATE_COUNCIL_HOLIDAYS_V1' as const,sourceId:'approved-calendar',sourceHash:'source-hash',sourceTitle:'国务院办公厅放假通知',sourceUrl:'https://www.gov.cn/zhengce/content/example.htm',fromDate:'2026-01-01',throughDate:'2026-12-31',holidayDates:['2026-10-01','2026-10-02','2026-10-03','2026-10-04','2026-10-05','2026-10-06','2026-10-07']};
const base:any={reason:'CUSTOMER_SCENE',policyVersion:'LUXURY_SCENE_V2',holidayCalendar:holidays,effectiveReturnAt:T,effectiveReturnSourceId:'quote',serviceEndAt:T+40*D,serviceEndSourceId:'segment',returnDisposition:'RESTORE_MAINCAR',actualReturnAt:null,asOf:T+2*D,mainMonthlyFen:3000000,occupiedMonthlyFen:3000000,dailyUpgradeFen:0,ruleHash:'rule',graceUsedMs:0,segments:[{kind:'PLATFORM_RESTORE_DELAY',startAt:T,endAt:T+2*D,evidenceId:'verified'}]};
test('V04 removes only fixed daily compensation; no-car rent and lower temporary car difference remain',()=>{
 const none=calculateScenarioException(base);assert.deepEqual(none.lines.map(l=>l.kind),['NO_VEHICLE_SERVICE_REMISSION']);assert.equal(none.netFen,-200000);
 const temp={monthlyFen:1500000,acceptedAt:T,deliveredAt:T,endedAt:null,acceptanceId:'accepted',deliveryId:'delivered'};
 const withCar=calculateScenarioException({...base,segments:[{...base.segments[0],temporaryVehicle:temp}]});assert.deepEqual(withCar.lines.map(l=>l.kind),['TEMPORARY_PRICE_DIFFERENCE']);assert.equal(withCar.netFen,-100000);
 const legacy={...base,policyVersion:'LUXURY_SCENE_V1'};delete legacy.holidayCalendar;assert.equal(calculateScenarioException(legacy).netFen,-400000);
 const late=calculateScenarioException({...base,asOf:T+2*D,segments:[{kind:'CUSTOMER_LATE',startAt:T,endAt:T+2*D,evidenceId:'late'}]});assert.equal(late.lines[0].kind,'LATE_SURCHARGE');assert.equal(late.netFen,195833);
});
test('seven exact days pause only published holiday intervals; ordinary weekends count',()=>{
 assert.equal(restorationDeadline(T,holidays),T+14*D);
 const noHoliday={...holidays,holidayDates:[]};assert.equal(restorationDeadline(T,noHoliday),T+7*D);
 assert.equal(restorationDeadline(Date.parse('2026-10-01T10:00:00+08:00'),holidays),Date.parse('2026-10-15T00:00:00+08:00'));
 const crossing=Date.parse('2026-09-30T23:30:00+08:00');assert.equal(restorationDeadline(crossing,holidays),crossing+14*D);
 for(const delta of [-1,0]){const end=T+14*D+delta,f={...base,asOf:end,segments:[{...base.segments[0],endAt:end}]};assert.equal(calculateScenarioException(f).qualifiesForExit,delta===0);assert.equal(calculateRemedyTimeline(f,[],[]).qualifiesForExit,delta===0);}
});
test('customer gaps, actual restoration and signed extensions preserve their eligibility boundaries',()=>{
 const end=T+16*D,delay={...base.segments[0],endAt:end};
 const gap={...base,asOf:end,segments:[{...delay,endAt:T+D},{kind:'CUSTOMER_DEFERRED_HANDOVER',startAt:T+D,endAt:T+2*D,evidenceId:'customer',readyEvidenceId:'ready',noticeEvidenceId:'notice'},{...delay,startAt:T+2*D}]};
 assert.equal(calculateRemedyTimeline(gap,[],[]).qualifiesForExit,true);
 const stopped={...base,asOf:end,segments:[delay],compensationStop:{kind:'MAINCAR_RESTORED',at:T+10*D,evidenceId:'actual'}};assert.equal(calculateRemedyTimeline(stopped,[],[]).qualifiesForExit,false);
 const extension={at:T+D,returnAt:T+10*D,sourceId:'signed-extension',dailyUpgradeFen:0,chargeStartAt:T+D};assert.equal(calculateRemedyTimeline({...base,asOf:end,segments:[delay]},[extension],[]).qualifiesForExit,false);
});
test('unknown policies and unreviewed or incomplete holiday sources fail closed',()=>{
 for(const c of [{...holidays,holidayDates:['2026-10-01','2026-10-01']},{...holidays,sourceHash:''},{...holidays,sourceUrl:'https://example.com/holiday'},{...holidays,holidayDates:['2027-01-01']}])assert.throws(()=>validateHolidayCalendar(c));
 assert.throws(()=>restorationDeadline(T,{...holidays,throughDate:'2026-10-02',holidayDates:['2026-10-01','2026-10-02']}));
 assert.throws(()=>calculateScenarioException({...base,holidayCalendar:undefined}));assert.throws(()=>calculateScenarioException({...base,policyVersion:'other'}));
});
test('approved scheduling separates holidays from closed weekdays and requires new source for new terms',()=>{
 const raw={schema:'LUXURY_SCENE_SCHEDULING_V2',scarcityByOfferVersion:{car:false},calendar:{fromDate:holidays.fromDate,throughDate:holidays.throughDate,workingDates:[],closedDates:['2026-09-30'],holidayDates:holidays.holidayDates,holidaySource:{title:holidays.sourceTitle,url:holidays.sourceUrl}}};
 const doc={id:'schedule',version:1,type:'luxury-scene-scheduling-v1',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(1),publishedAt:new Date(2),content:JSON.stringify(raw)};
 const current={segmentedPolicy:{commercialRevision:luxuryCommercialRevision}};
 const read=parseSchedulingSource(doc,'car',current);assert.deepEqual(read.holidayCalendar!.holidayDates,holidays.holidayDates);assert.deepEqual(read.calendar.closedDates,['2026-09-30']);
 const old={...raw,schema:'LUXURY_SCENE_SCHEDULING_V1',calendar:{fromDate:holidays.fromDate,throughDate:holidays.throughDate,workingDates:[],closedDates:[]}};
 assert.throws(()=>parseSchedulingSource({...doc,content:JSON.stringify(old)},'car',current));assert.doesNotThrow(()=>parseSchedulingSource({...doc,content:JSON.stringify(old)},'car'));
});
test('explicit offer revision makes new policy immutable without changing existing product or offer hashes',()=>{
 const row={id:'v1',offerId:'o',version:1,title:'GT',description:'promise',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'good',vehicleIds:['v'],productVersionId:'p',policyDraft:{monthlyPolicyDocumentId:'mileage',scenePolicyDocumentId:'scene',specialRestrictions:'Shanghai',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
 const p={configurationVersion:3,businessKind:'LUXURY_MAINCAR',productVersionId:'p',minimumTermMonths:3,months:3,mileagePerMonthKm:1500,monthlyFeeAmount:3000000,excessMileagePriceAmount:1500},models=[{id:'m',brand:'synthetic',name:'GT',modelYear:2024}];
 const docs=(newer:boolean)=>[{id:'mileage',type:'usage-policy-luxury-maincar-monthly-v'+(newer?'2':'1')},{id:'scene',type:'luxury-scene-policy-v'+(newer?'2':'1')}].map(d=>({...d,version:1,content:'approved',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
 const old=buildMainCarSnapshot(row,p,docs(false),models),current=buildMainCarSnapshot({...row,policyDraft:{...row.policyDraft,commercialRevision:luxuryCommercialRevision}},p,docs(true),models);
 assert.deepEqual(old.segmentedPolicy,{...legacySegmentedCommercialPolicy,scarceVehicle:false});assert.equal(isCurrentLuxuryCommercialPolicy(old),false);assert.equal(isCurrentLuxuryCommercialPolicy(current),true);
 assert.equal(current.segmentedPolicy!.temporaryCompensationDailyAmount,0);assert.equal(current.scenePolicy.policyVersion,'LUXURY_SCENE_V2');assert.equal(assertMainCarSnapshot(old).snapshotHash,old.snapshotHash);assert.equal(assertMainCarSnapshot(current).snapshotHash,current.snapshotHash);
 const data={...current,segmentedPolicy:{...current.segmentedPolicy,temporaryCompensationDailyAmount:50000}};delete (data as any).snapshotHash;assert.throws(()=>assertMainCarSnapshot({...data,snapshotHash:canonicalHash(data)}));
 assert.throws(()=>buildMainCarSnapshot({...row,policyDraft:{...row.policyDraft,commercialRevision:luxuryCommercialRevision}},p,docs(false),models));
});

test('signed immediate extension restarts the new seven-day clock without changing historical calculation',()=>{
 const end=T+10*D,f={...base,holidayCalendar:{...holidays,holidayDates:[]},asOf:end,segments:[{...base.segments[0],endAt:end}]};
 const extension={at:T+6*D,returnAt:T+6*D,sourceId:'signed',dailyUpgradeFen:0,chargeStartAt:T+6*D};
 assert.equal(calculateRemedyTimeline(f,[extension],[]).qualifiesForExit,false);
 const legacy={...f,policyVersion:'LUXURY_SCENE_V1'};delete legacy.holidayCalendar;
 assert.equal(calculateRemedyTimeline(legacy,[extension],[]).qualifiesForExit,true);
});

test('settlements verify the exact frozen historical calendar and reject edits or missing coverage',async()=>{
 const raw={schema:'LUXURY_SCENE_SCHEDULING_V2',scarcityByOfferVersion:{car:false},calendar:{fromDate:holidays.fromDate,throughDate:holidays.throughDate,workingDates:[],closedDates:[],holidayDates:holidays.holidayDates,holidaySource:{title:holidays.sourceTitle,url:holidays.sourceUrl}}};
 const doc={id:'frozen',version:1,type:'luxury-scene-scheduling-v1',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(1),publishedAt:new Date(2),content:JSON.stringify(raw)},source={segmentedPolicy:{commercialRevision:luxuryCommercialRevision}};
 const scheduling=parseSchedulingSource(doc,'car',source),quote={commercialRevision:luxuryCommercialRevision,rule:{policyVersion:'LUXURY_SCENE_V2'},sceneOfferVersionId:'car',scheduling},reads:string[]=[];
 const tx={legalDocument:{findUnique:async({where}:any)=>{reads.push(where.id);return{...doc,status:'RETIRED'};}}};
 assert.deepEqual(await frozenRestorationCalendar(tx,source,quote),scheduling.holidayCalendar);assert.deepEqual(reads,['frozen']);
 await assert.rejects(frozenRestorationCalendar(tx,source,{...quote,scheduling:{...scheduling,holidayCalendar:{...scheduling.holidayCalendar,holidayDates:[]}}}));
 await assert.rejects(frozenRestorationCalendar({legalDocument:{findUnique:async()=>({...doc,status:'DRAFT'})}},source,quote));
 await assert.rejects(frozenRestorationCalendar({legalDocument:{findUnique:async()=>({...doc,content:JSON.stringify({...raw,calendar:{...raw.calendar,closedDates:['2026-12-01']}})})}},source,quote));
 assert.equal(await frozenRestorationCalendar({}, {}, quote),undefined);
 const short={...scheduling,holidayCalendar:{...scheduling.holidayCalendar!,throughDate:'2026-10-12'}};
 assert.throws(()=>requireRestorationCalendar(source,short,T,T+40*D));
 assert.doesNotThrow(()=>requireRestorationCalendar(source,short,T,T+2*D));
});

test('new commercial revision selects V2 scene and main signing families without borrowing old text',async()=>{
 const current={schema:'LUXURY_MAINCAR_SEGMENTED_V1',segmentedPolicy:{commercialRevision:luxuryCommercialRevision}},old={schema:'LUXURY_MAINCAR_SEGMENTED_V1'};
 assert.equal(mainCarSigningKind(current),luxuryCommercialRevision);assert.equal(mainCarSigningKind(old),'LUXURY_MAINCAR_SEGMENTED_V1');assert.equal(mainCarSigningKind({schema:'LUXURY_MAINCAR_V1'}),true);assert.equal(mainCarSigningKind({}),false);
 const doc=(type:string)=>({id:type,type,version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(1),publishedAt:new Date(2),content:JSON.stringify({schema:type,body:type,requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']})});
 const docs=[doc('ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1'),doc(currentSegmentedSceneTemplateType)],tx={legalDocument:{findMany:async({where}:any)=>docs.filter(d=>d.type===where.type)}};
 assert.equal((await readSceneTemplate(tx,current)).schema,currentSegmentedSceneTemplateType);assert.equal((await readSceneTemplate(tx,old)).schema,docs[0].type);
 const d=docs[1],ref={documentId:d.id,version:d.version,contentHash:hash(d.content),mainOwnerId:'owner',sceneOwnerId:'owner',schema:d.type};
 assert.equal(sceneBody(d,'VEHICLE_SWAP',ref),d.type);assert.throws(()=>sceneBody(d,'VEHICLE_SWAP',{...ref,schema:docs[0].type}));
 await assert.rejects(readSceneTemplate({legalDocument:{findMany:async()=>[docs[0]]}},current));
});
