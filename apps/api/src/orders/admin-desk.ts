import {Prisma} from '@prisma/client';
import {z} from 'zod';
import {allowed} from '../auth/role-policy';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {orderLine} from './admin-lines';
import {signingProgress} from '../maincar-orders/signing-progress';
import {initialStatus} from '../maincar-orders/initial-status';
import {deliveryProgress} from '../maincar-orders/delivery-progress';
import {listTerms,verifiedOrderVehicle} from './admin-query';

const stages=['review','sign','pay','delivery','active','settle','closed'] as const;
const date=z.string().regex(/^(19|20)\d\d-\d\d-\d\d$/).refine(value=>{
 const time=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
});
const sources=['direct','application','maincar','legacy','draw','order'] as const;
const query=z.object({
 line:orderLine.optional(),stage:z.enum(['all',...stages]).default('all'),
 keyword:z.string().trim().max(100).refine(s=>!/[\x00-\x1f\x7f]/.test(s)).default(''),
 lookup:z.string().regex(/^[A-Za-z0-9_-]{1,96}$/).optional(),
 source:z.enum(sources).optional(),months:z.coerce.number().int().min(1).max(120).optional(),
 from:date.optional(),to:date.optional(),
 sort:z.enum(['newest','oldest']).default('newest'),
 page:z.coerce.number().int().positive().max(10000).default(1),
 pageSize:z.coerce.number().int().positive().max(100).default(20),
}).strict().refine(q=>!!q.line!==!!q.lookup&&(!q.from||!q.to||q.from<=q.to));
type Tx=Prisma.TransactionClient;
type Row={
 number:string;line:z.infer<typeof orderLine>;stage:typeof stages[number];source:typeof sources[number];
 applicationId:string|null;orderId:string|null;status:string;customer:string|null;phoneHint:string|null;
 createdAt:string;vehicle:string|null;vehicleId:string|null;packageName:string|null;plate:string|null;months:number|null;monthlyFeeAmount:number|null;
 cid:string;effectiveTermsVersionId:string|null;directActivated:boolean;
};
type Result={items:Row[];total:number;counts:Record<string,number>};

// These existing progress readers only inspect signed evidence, bookkeeping and
// the latest handover. They never create tasks, reclaim reservations or pay.
async function directSubstate(tx:Tx,row:Row,checkout:any){
 if(!checkout||checkout.customerId!==row.cid||checkout.applicationId!==row.applicationId||
   checkout.orderId!==row.orderId||checkout.id!==row.orderId)return 'EXCEPTION';
 if(row.stage==='sign'){
  const {signingStep}=await signingProgress(tx,checkout,true,true);
  const names:Record<string,string>={CUSTOMER:'SIGN_CUSTOMER',RESUME:'SIGN_CUSTOMER',OWNER:'SIGN_OWNER',
   PLATFORM:'SIGN_PLATFORM',ARCHIVING:'ARCHIVING',PREPARING:'PREPARING',CHECKING:'SIGN_VERIFY'};
  return names[signingStep]||'SIGN_CHECK';
 }
 if(row.stage==='pay'){
  if(checkout.activatedAt)return row.status;
  const state=await initialStatus(tx,checkout,true,true);
  if(state.phase==='PENDING_PAYMENT')return row.status;
  if('bills' in state&&state.bills?.length&&state.bills.every(b=>b.status==='PAID'))return 'DELIVERY_CHECK';
  return row.status==='PART_PAID'?row.status:'PAY_CHECK';
 }
 const progress=await deliveryProgress(tx,checkout,true,true,!!checkout.activatedAt);
 const delivery='delivery' in progress?progress.delivery:null;
 if(progress.phase==='EXCEPTION'||(progress.phase==='PENDING_ASSIGNMENT'&&!delivery?.taskId))return 'DELIVERY_CHECK';
 if(delivery&&'status' in delivery&&delivery.status==='OBJECTION_SUBMITTED')return 'OBJECTION';
 return progress.phase;
}

const amount=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=2147483647?Number(v):null;

// IDs are joined only through persisted, customer-scoped foreign keys. In
// particular a plate, catalogue name or matching price never identifies a lead.
export async function readOrderDesk(tx:Tx,actor:StaffActor,raw:unknown){
 await requireCurrentStaff(tx,actor,'orders',false);
 const parsed=query.safeParse(raw);
 ensure(parsed.success,400,'VALIDATION','请核对产品线、查询条件和日期范围');
 const q=parsed.data;
 const applications=allowed(actor.role,'applications',false);
 const luxury=applications&&allowed(actor.role,'luxury',false);
 const phone=applications&&allowed(actor.role,'customers',false);
 const payment=allowed(actor.role,'bills',false);
 const field=allowed(actor.role,'handovers',false);
 const exact=q.lookup;
 const text='%'+q.keyword.replace(/[\\%_]/g,'\\$&')+'%';
 const from=q.from?new Date(q.from+'T00:00:00+08:00'):null;
 const until=q.to?new Date(Date.parse(q.to+'T00:00:00+08:00')+86400000):null;
 const now=new Date();
 const verified=await verifiedOrderVehicle(tx,{keyword:''});
 const sort=q.sort==='oldest'?Prisma.sql`"createdAt" ASC,"number" ASC`:Prisma.sql`"createdAt" DESC,"number" DESC`;
 const scope=exact?Prisma.sql`("number"=${exact} OR "orderId"=${exact} OR "applicationId"=${exact})`:
  Prisma.sql`line=${q.line}`;
 const keyword=q.keyword?Prisma.sql`AND ("number" ILIKE ${text} OR "orderId" ILIKE ${text}
  OR "applicationId" ILIKE ${text} OR customer ILIKE ${text} OR "packageName" ILIKE ${text}
  OR vehicle ILIKE ${text} OR plate ILIKE ${text} OR vin ILIKE ${text}
  ${phone?Prisma.sql`OR mobile ILIKE ${text}`:Prisma.empty})`:Prisma.empty;

 const matched=Prisma.sql`WITH base AS (
 SELECT
  CASE WHEN o.id IS NOT NULL AND a."businessKind" IS NOT NULL AND o."businessKind" IS NOT NULL
      AND a."businessKind"<>o."businessKind" THEN 'unclassified'
   WHEN d.id IS NOT NULL OR r.id IS NOT NULL THEN 'maincar'
   WHEN b.id IS NOT NULL THEN 'draw' WHEN l.id IS NOT NULL THEN 'legacy'
   ELSE CASE COALESCE(o."businessKind",a."businessKind")
    WHEN 'STANDARD_SUBSCRIPTION' THEN 'ev' WHEN 'LUXURY_MAINCAR' THEN 'maincar'
    WHEN 'LUXURY_BLIND_BOX' THEN 'draw' WHEN 'LUXURY_LEGACY' THEN 'legacy' ELSE 'unclassified' END
  END AS line,
  COALESCE(d.id,r.id,b.id,l.id,CASE WHEN ${applications} THEN a.id END,o.id) AS "number",
  CASE WHEN d.id IS NOT NULL THEN 'direct' WHEN r.id IS NOT NULL THEN 'maincar'
    WHEN b.id IS NOT NULL THEN 'draw' WHEN l.id IS NOT NULL THEN 'legacy'
    WHEN ${applications} AND a.id IS NOT NULL THEN 'application' ELSE 'order' END AS source,
  CASE WHEN ${applications} THEN a.id END AS "applicationId",o.id AS "orderId",
  COALESCE(d."createdAt",r."createdAt",b."createdAt",l."createdAt",a."createdAt",o."createdAt") AS "createdAt",
  CASE WHEN o.id IS NOT NULL THEN o.status::text
    WHEN d.phase IN ('PENDING_REVIEW','NEEDS_INFO') AND d."expiresAt"<=${now} THEN 'EXPIRED'
    WHEN d.id IS NOT NULL THEN d.phase
    WHEN COALESCE(r.status,b.status,l.status) IN ('CANCELLED','REJECTED','EXPIRED') THEN COALESCE(r.status,b.status,l.status)
    ELSE COALESCE(a.status::text,r.status,b.status,l.status,'UNKNOWN') END AS state,
  c.name AS customer,${phone?Prisma.sql`c.mobile`:Prisma.sql`NULL::text`} AS mobile,
  ${allowed(actor.role,'vehicles',false)?Prisma.sql`v.id`:Prisma.sql`NULL::text`} AS "vehicleId",
  NULLIF(concat_ws(' ',v.brand,v.model),'') AS vehicle,v."plateNumber" AS plate,v.vin,
  COALESCE(b."packageSnapshot"->>'name',l."packageSnapshot"->>'title',l."packageSnapshot"->>'name',r."offerSnapshot"->>'title',
    o."finalPlanSnapshot"#>>'{blindBoxPackageSnapshot,name}',o."finalPlanSnapshot"#>>'{luxuryPackageSnapshot,title}',o."finalPlanSnapshot"#>>'{luxuryPackageSnapshot,name}',
    a."blindBoxPackageSnapshot"->>'name',a."luxuryPackageSnapshot"->>'title',a."luxuryPackageSnapshot"->>'name',a."mainCarSnapshot"->>'title',
    o."finalPlanSnapshot"#>>'{productSnapshot,name}',CASE WHEN o.id IS NULL THEN p.name END) AS "packageName",
  CASE WHEN o."effectiveTermsVersionId" IS NOT NULL THEN et.snapshot->>'months'
   WHEN o.id IS NOT NULL THEN o."finalPlanSnapshot"->>'months'
   ELSE COALESCE(d."subscriptionMonths"::text,fp.months::text,r."requestedMonths"::text,
    b."segmentMonths"::text,a."mainCarRequestedMonths"::text,l."packageSnapshot"->>'months',r."offerSnapshot"->>'months',p.months::text) END AS term,
  CASE WHEN o.id IS NOT NULL THEN o."finalPlanSnapshot"->>'monthlyFeeAmount'
   ELSE COALESCE(d."monthlyFen"::text,fp."monthlyFeeAmount"::text,
    b."packageSnapshot"->>'monthlyFen',r."offerSnapshot"->>'firstMonthRentFen',r."offerSnapshot"->>'monthlyFeeAmount',l."packageSnapshot"->>'monthlyFeeAmount',
    p."monthlyFeeAmount"::text) END AS rate,
  o."effectiveTermsVersionId",d."activatedAt" IS NOT NULL AS "directActivated",
  c.id AS cid
 FROM (SELECT * FROM "Application" WHERE ${applications}) a FULL JOIN "Order" o ON o."applicationId"=a.id AND o."customerId"=a."customerId"
 FULL JOIN (SELECT * FROM "MainCarCheckout" WHERE ${luxury}) d ON d."applicationId"=a.id AND d."customerId"=a."customerId"
   AND a."businessKind"='LUXURY_MAINCAR' AND d."originAppId"=a."originAppId" AND d."orderId"=o.id AND d.id=o.id
 FULL JOIN (SELECT * FROM "MainCarRequest" WHERE ${luxury}) r ON r."applicationId"=a.id AND r."customerId"=a."customerId"
   AND a."businessKind"='LUXURY_MAINCAR' AND r."originAppId"=a."originAppId" AND (d.id IS NULL OR r.id=d.id)
 FULL JOIN (SELECT * FROM "LuxuryBlindBoxRequest" WHERE ${luxury} AND "appId"=${luxuryAppId}) b ON b."applicationId"=a.id AND b."customerId"=a."customerId"
   AND a."businessKind"='LUXURY_BLIND_BOX' AND b."appId"=a."originAppId"
 FULL JOIN (SELECT * FROM "LuxuryApplication" WHERE ${luxury}) l ON l."applicationId"=a.id AND l."customerId"=a."customerId"
   AND a."businessKind"='LUXURY_LEGACY'
 JOIN "Customer" c ON c.id=COALESCE(o."customerId",a."customerId",d."customerId",r."customerId",b."customerId",l."customerId")
 LEFT JOIN "SubscriptionPlan" p ON p.id=a."subscriptionPlanId" AND o.id IS NULL
 LEFT JOIN "OrderTermsVersion" et ON et.id=o."effectiveTermsVersionId" AND et."orderId"=o.id AND et."effectiveAt"<=${now}
 LEFT JOIN LATERAL (SELECT f.months,f."monthlyFeeAmount" FROM "FinalPlan" f WHERE f."applicationId"=a.id
   ORDER BY f.revision DESC,f.id DESC LIMIT 1) fp ON o.id IS NULL
 ${verified.join}
 LEFT JOIN "Vehicle" v ON v.id=CASE WHEN o.id IS NOT NULL THEN ${verified.id}
  ELSE COALESCE(d."vehicleId",r."assignedVehicleId",l."assignedVehicleId",a."vehicleId") END
 ), matches AS (
 SELECT * FROM base WHERE ${scope} ${keyword}
  ${q.source?Prisma.sql`AND source=${q.source}`:Prisma.empty}
  ${from?Prisma.sql`AND "createdAt">=${from}`:Prisma.empty}
  ${until?Prisma.sql`AND "createdAt"<${until}`:Prisma.empty}
 )`;

 // Only verified amendments count towards a duration filter. Validate candidate
 // heads with the single-order reader before counting, using this same transaction.
 let termFilter=Prisma.empty;
 const validated=new Map<string,Awaited<ReturnType<typeof listTerms>>>();
 if(q.months){
  const candidates=await tx.$queryRaw<{id:string;customerId:string;effectiveTermsVersionId:string}[]>(Prisma.sql`
    ${matched} SELECT o.id,o."customerId",o."effectiveTermsVersionId",o."serviceAnchor",o."contractMode",o."finalPlanSnapshot"
    FROM matches m JOIN "Order" o ON o.id=m."orderId" AND o."customerId"=m.cid
      AND o."effectiveTermsVersionId"=m."effectiveTermsVersionId" WHERE m.term=${String(q.months)}`);
  for(const order of candidates){
   const terms=await listTerms(tx,order);
   if(terms?.months===q.months)validated.set(order.id,terms);
  }
  termFilter=Prisma.sql`WHERE months=${q.months} AND ("effectiveTermsVersionId" IS NULL OR "orderId"=ANY(${[...validated.keys()]}::text[]))`;
 }

 // Accounting can clear before insurance/stock is revalidated. Only the
 // existing reconciled-receipt check can move this exceptional *display* stage.
 const recheck:string[]=[];
 if(luxury&&payment&&(q.line==='maincar'||exact)){
  const cleared=await tx.$queryRaw<{id:string}[]>(Prisma.sql`
   ${matched} SELECT d.id,d."customerId",d."applicationId",d."orderId",d."vehicleId",d."monthlyFen",d."depositFen",d."reviewSnapshot"
    FROM matches m JOIN "MainCarCheckout" d ON m."number"=d.id AND m."orderId"=d.id AND m.cid=d."customerId" AND m."applicationId"=d."applicationId"
    WHERE m.source='direct' AND m.state='AWAITING_PAYMENT' AND NOT m."directActivated"
      AND EXISTS (SELECT 1 FROM "Bill" b WHERE b."orderId"=d.id AND b."customerId"=m.cid AND b.type='SUBSCRIPTION' AND b.sequence=1 AND b.status='PAID')
      AND (d."depositFen"=0 OR EXISTS (SELECT 1 FROM "Bill" b WHERE b."orderId"=d.id AND b."customerId"=m.cid AND b.type='DEPOSIT' AND b.status='PAID'))`);
  for(const checkout of cleared){
   const state=await initialStatus(tx,checkout,true,true);
   if('bills' in state&&state.bills?.length&&state.bills.every(b=>b.status==='PAID'))recheck.push(checkout.id);
  }
 }
 const [result]=await tx.$queryRaw<Result[]>(Prisma.sql`
 ${matched}, filtered AS (
 SELECT base.*,
  CASE WHEN term ~ '^[0-9]{1,3}$' THEN term::int END AS months,
  CASE WHEN state IN ('CANCELLED','COMPLETED','REJECTED','EXPIRED','DECLINED','WITHDRAWN') THEN 'closed'
   WHEN state IN ('AWAITING_CONTRACT_REVIEW','AWAITING_SIGNATURE') THEN 'sign'
   WHEN state='AWAITING_PAYMENT' AND "orderId"=ANY(${recheck}::text[]) THEN 'delivery'
   WHEN state='AWAITING_PAYMENT' THEN 'pay'
   WHEN state='AWAITING_HANDOVER' THEN 'delivery'
   WHEN state='SETTLING' OR (state='ACTIVE' AND EXISTS (
    SELECT 1 FROM "LuxurySubscription" ls WHERE ls."orderId"=base."orderId" AND ls."customerId"=cid
    AND (ls.status='CLOSED' OR (ls.status='PAUSED' AND EXISTS (SELECT 1 FROM "LuxurySubscriptionSettlement" ss
      WHERE ss."subscriptionId"=ls.id AND ss."orderId"=ls."orderId" AND ss."customerId"=cid
       AND ss.status IN ('PROPOSED','REVIEWED','CONFIRMED'))))
   )) THEN 'settle'
   WHEN state='ACTIVE' THEN 'active'
   ELSE 'review' END AS stage
 FROM matches base
 ), scoped AS (SELECT * FROM filtered ${termFilter}),
 counters AS (SELECT stage,count(*)::int AS n FROM scoped GROUP BY stage),
 paged AS (SELECT * FROM scoped ${q.stage!=='all'?Prisma.sql`WHERE stage=${q.stage}`:Prisma.empty}
   ORDER BY ${sort} OFFSET ${(q.page-1)*q.pageSize} LIMIT ${q.pageSize}),
 shown AS (
 SELECT "number",line,stage,source,"applicationId","orderId",customer,"createdAt",vehicle,"vehicleId",plate,"packageName",
  cid,"effectiveTermsVersionId","directActivated",months,
  CASE WHEN mobile ~ '^[0-9]{11}$' THEN left(mobile,3)||'****'||right(mobile,4) END AS "phoneHint",
  CASE WHEN rate ~ '^[0-9]{1,10}$' AND length(rate)<=10 THEN rate::bigint END AS "monthlyFeeAmount",
  CASE
   WHEN stage='sign' AND state='AWAITING_SIGNATURE' THEN COALESCE((
    SELECT CASE WHEN c.status='SIGNED' THEN 'ARCHIVING'
     WHEN c.status IN ('EXPIRED','REJECTED') THEN 'SIGN_CHECK'
     WHEN c.status='DRAFT' THEN 'PREPARING'
     ELSE 'AWAITING_SIGNATURE' END FROM "Contract" c
      WHERE c."orderId"=s."orderId" AND c."customerId"=s.cid AND c.kind='SUBSCRIPTION'
      ORDER BY c."createdAt" DESC,c.id DESC LIMIT 1),'PREPARING')
   WHEN stage='pay' AND ${payment} THEN CASE
    WHEN EXISTS(SELECT 1 FROM "Bill" b JOIN "Payment" p ON p."billId"=b.id AND p."customerId"=b."customerId"
     WHERE b."orderId"=s."orderId" AND b."customerId"=s.cid AND p."reconciliationRequired") THEN 'PAY_CHECK'
    WHEN EXISTS(SELECT 1 FROM "Bill" b WHERE b."orderId"=s."orderId" AND b."customerId"=s.cid
      AND b.status<>'VOID' AND b."paidAmount">0)
     THEN CASE WHEN EXISTS(SELECT 1 FROM "Bill" b WHERE b."orderId"=s."orderId" AND b."customerId"=s.cid AND b.status<>'VOID' AND b."paidAmount"<b.amount)
      THEN 'PART_PAID' ELSE 'PAY_CHECK' END ELSE state END
   WHEN stage='delivery' AND state='AWAITING_PAYMENT' THEN 'DELIVERY_CHECK'
   WHEN stage='delivery' AND ${field} THEN COALESCE((
    SELECT CASE h.status WHEN 'CUSTOMER_CONFIRMED' THEN 'CONFIRM_START' WHEN 'PUBLISHED' THEN 'CONFIRM_HANDOVER'
     WHEN 'OBJECTION_SUBMITTED' THEN 'OBJECTION' ELSE 'HANDOVER' END FROM "Handover" h
      WHERE h."orderId"=s."orderId" AND h."customerId"=s.cid AND h.type='DELIVERY'
      AND h.status NOT IN ('SUPERSEDED','COMPLETED') ORDER BY h."createdAt" DESC,h.id DESC LIMIT 1),
    CASE WHEN EXISTS(SELECT 1 FROM "FieldHandoverTask" t WHERE t."orderId"=s."orderId" AND t.type='DELIVERY'
     AND t.status NOT IN ('COMPLETED','CANCELLED','CLOSED','AWAITING_ASSIGNMENT')) THEN 'HANDOVER'
     WHEN line='draw' AND NOT EXISTS(SELECT 1 FROM "LuxuryBlindBoxAllocation" ba WHERE ba."orderId"=s."orderId" AND ba."customerId"=s.cid AND ba."currentVehicleId" IS NOT NULL) THEN 'DRAW'
     WHEN source='direct' THEN 'PENDING_ASSIGNMENT' ELSE state END)
   WHEN stage='active' THEN CASE
    WHEN EXISTS(SELECT 1 FROM "LuxurySubscription" ls WHERE ls."orderId"=s."orderId" AND ls."customerId"=s.cid AND ls.status='PAUSED') THEN 'PAUSED'
    WHEN EXISTS(SELECT 1 FROM "LuxuryServiceSegment" sg WHERE sg."orderId"=s."orderId" AND sg."customerId"=s.cid
      AND sg."returnRequestedAt" IS NOT NULL AND sg."actualReturnAt" IS NULL AND sg.status NOT IN ('CANCELLED','RETURNED')) THEN 'RETURN_REQUESTED'
    WHEN EXISTS(SELECT 1 FROM "LuxuryScenarioBooking" sb WHERE sb."orderId"=s."orderId" AND sb."customerId"=s.cid AND sb."closedAt" IS NULL)
      OR EXISTS(SELECT 1 FROM "OrderChange" oc WHERE oc."orderId"=s."orderId" AND oc."customerId"=s.cid AND oc.kind='VEHICLE_CHANGE' AND oc.status NOT IN ('CANCELLED','REJECTED','APPLIED')) THEN 'EXCHANGING'
    WHEN line='draw' AND EXISTS(SELECT 1 FROM "LuxuryBlindBoxRotationNotice" n JOIN "LuxuryBlindBoxCustody" hc ON hc.id=n."custodyId"
      WHERE n."orderId"=s."orderId" AND n."customerId"=s.cid AND n."withdrawnAt" IS NULL AND hc."returnedAt" IS NULL)
      THEN 'ROTATION' ELSE state END
   WHEN stage='settle' AND ${payment} THEN CASE
    WHEN EXISTS(SELECT 1 FROM "Bill" b JOIN "Payment" p ON p."billId"=b.id JOIN "Refund" r ON r."paymentId"=p.id
      WHERE b."orderId"=s."orderId" AND b."customerId"=s.cid AND r."customerId"=s.cid AND r.status IN ('PENDING_APPROVAL','PROCESSING')) THEN 'REFUNDING'
    WHEN EXISTS(SELECT 1 FROM "Bill" b WHERE b."orderId"=s."orderId" AND b."customerId"=s.cid AND b.status='PENDING' AND b."paidAmount"<b.amount)
      THEN 'SUPPLEMENT' ELSE 'SETTLING' END
   ELSE state END AS status
 FROM paged s)
 SELECT COALESCE((SELECT jsonb_agg(to_jsonb(shown) ORDER BY ${sort}) FROM shown),'[]'::jsonb) AS items,
   COALESCE((SELECT jsonb_object_agg(stage,n) FROM counters),'{}'::jsonb) AS counts`);
 const counts={all:0} as Record<string,number>;
 for(const stage of stages){counts[stage]=result.counts[stage]??0;counts.all+=counts[stage];}
 if(exact)ensure(counts.all<=1,409,'ORDER_REFERENCE_CONFLICT','关联编号不唯一，请核对历史记录');
 const directIds=result.items.filter(r=>r.source==='direct'&&r.orderId&&(
   r.stage==='sign'||r.stage==='pay'&&payment||r.stage==='delivery'&&field)).map(r=>r.number);
 const checkouts=new Map((directIds.length?await tx.mainCarCheckout.findMany({
  where:{id:{in:directIds}},select:{id:true,customerId:true,applicationId:true,orderId:true,vehicleId:true,
  monthlyFen:true,depositFen:true,activatedAt:true,expiresAt:true,reviewSnapshot:true}
 }):[]).map(r=>[r.id,r]));
 // Renewal and swap validation needs the original, private plan as well as the
 // effective head. Fetch only the rows on this page that have an amendment.
 const amendedIds=result.items.flatMap(r=>r.orderId&&r.effectiveTermsVersionId&&!validated.has(r.orderId)?[r.orderId]:[]);
 const amended=new Map((amendedIds.length?await tx.order.findMany({where:{id:{in:amendedIds}},
  select:{id:true,customerId:true,effectiveTermsVersionId:true,serviceAnchor:true,contractMode:true,finalPlanSnapshot:true}
 }):[]).map(r=>[r.id,r]));
 const items=await Promise.all(result.items.map(async row=>{
  const {cid,effectiveTermsVersionId,...visible}=row;
  let months=row.months,rate=row.monthlyFeeAmount;
  if(row.orderId&&effectiveTermsVersionId){
   const order=amended.get(row.orderId);
   const terms=validated.get(row.orderId)??(order&&order.customerId===cid&&order.effectiveTermsVersionId===effectiveTermsVersionId
    ?await listTerms(tx,order):null);
   months=terms?.months;rate=terms?.monthlyFeeAmount;
  }
  const status=row.status!=='DELIVERY_CHECK'&&checkouts.has(row.number)?await directSubstate(tx,row,checkouts.get(row.number)):row.status;
  return {...visible,status,createdAt:new Date(String(row.createdAt)+'Z').toISOString(),months:amount(months)||null,monthlyFeeAmount:amount(rate)};
 }));
 return {items,counts,page:q.page,pageSize:q.pageSize,total:counts[q.stage]};
}
