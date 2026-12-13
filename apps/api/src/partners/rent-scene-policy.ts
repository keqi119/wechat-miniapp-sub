import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {earlyReturnScenarioPrice} from '../luxury-scenarios/early-return';
import {roundedFen} from '../luxury-scenarios/pricing-types';
import type {RentDrive,SignedWindow} from './rent-performance-policy';

export function sceneCheck(value:unknown):asserts value{
 ensure(value,409,'C03_SCENE_SOURCE','请核对原签补差范围、往返交接和已确认的场景费用');
}

export function sceneParticipation(d:RentDrive,t:SignedWindow['term'],reason:string):'INCLUDED'|'MANUAL'|'PROVIDER'|'EXCLUDED'{
 sceneCheck(d.source==='SCENE'&&d.mode==='REVENUE_SHARE'&&d.startAt<d.endAt&&
  t.mode==='REVENUE_SHARE'&&d.vehicleId===t.vehicleId&&d.vin===t.vin&&
  t.partnerRateBps===d.partnerRateBps&&Number.isInteger(t.partnerRateBps)&&t.partnerRateBps>=0&&t.partnerRateBps<=10000);
 if(reason==='PROVIDER_REPLACEMENT')return 'PROVIDER';
 sceneCheck(reason==='CUSTOMER_SCENE'&&['ACTUAL_VIN','AS_SIGNED','EXCLUDE'].includes(t.sceneDifference));
 if(t.sceneDifference==='EXCLUDE')return 'EXCLUDED';
 if(t.sceneDifference==='AS_SIGNED'||t.rounding!=='LARGEST_REMAINDER')return 'MANUAL';
 return 'INCLUDED';
}
export type SceneCharge={
 kind:'SCENE'|'EXTENSION';billId:string;quoteId:string;quoteHash:string;assignmentId:string;
 days:number;dailyUpgradeFen:number;upgradeFen:number;serviceFen:number;transportFen:number;grossFen:number;
};
type Repriced=ReturnType<typeof earlyReturnScenarioPrice>&{reductionAmount:number};
const cents=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;

// Work from the particular fee in the frozen quote. The service and transport
// components can be reduced independently, and are not shared with this vehicle.
export function sceneIncome(d:RentDrive,t:SignedWindow['term'],b:SceneCharge,confirmed?:Repriced){
 sceneCheck(sceneParticipation(d,t,'CUSTOMER_SCENE')==='INCLUDED'&&t.mode==='REVENUE_SHARE');
 sceneCheck(b.assignmentId===d.id&&b.billId&&b.quoteId&&/^[a-f0-9]{64}$/.test(b.quoteHash)&&
  [b.dailyUpgradeFen,b.upgradeFen,b.serviceFen,b.transportFen,b.grossFen].every(cents)&&
  Number.isSafeInteger(b.days)&&b.days<=14&&b.upgradeFen===b.days*b.dailyUpgradeFen&&
  b.grossFen===b.upgradeFen+b.serviceFen+b.transportFen);
 if(b.kind==='SCENE')sceneCheck(b.days>=3&&b.serviceFen===80000);
 else sceneCheck(b.kind==='EXTENSION'&&b.days>0&&!b.serviceFen&&!b.transportFen&&!confirmed);
 if(confirmed){
  const expected=earlyReturnScenarioPrice({actualStartAt:d.startAt,actualReturnAt:d.endAt,
   confirmedDays:b.days,dailyUpgradeFen:b.dailyUpgradeFen,confirmedTransportFen:b.transportFen,
   performedTransportFen:confirmed.transportFen});
  sceneCheck(canonicalHash({...expected,reductionAmount:b.grossFen-expected.totalFen})===canonicalHash(confirmed));
 }
 const basisFen=confirmed?.upgradeFen??b.upgradeFen,chargedDays=confirmed?.chargedDays??b.days;
 const reductionFen=b.upgradeFen-basisFen,adjustedTransportFen=confirmed?.transportFen??b.transportFen;
 const totalReductionFen=confirmed?.reductionAmount??0;
 sceneCheck(cents(reductionFen)&&cents(totalReductionFen)&&totalReductionFen===reductionFen+b.transportFen-adjustedTransportFen);
 const partnerFen=roundedFen(BigInt(basisFen)*BigInt(t.partnerRateBps),10000n);
 return {kind:b.kind,billId:b.billId,quoteId:b.quoteId,quoteHash:b.quoteHash,days:b.days,chargedDays,dailyUpgradeFen:b.dailyUpgradeFen,
  grossFen:b.grossFen,serviceFen:b.serviceFen,transportFen:b.transportFen,adjustedTransportFen,totalReductionFen,
  upgradeFen:b.upgradeFen,reductionFen,basisFen,partnerFen,platformFen:basisFen-partnerFen};
}
