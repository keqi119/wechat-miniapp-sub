import { DAY_MS, exactKeys, instant, integer, money, roundedFen, sceneDailyRentPricingRule, source } from './pricing-types'
import type { ScenarioPricingInput, ScenarioPrice, ScenePricingRule } from './pricing-types'
export type { ScenarioPricingInput, ScenarioPrice } from './pricing-types'

const sceneServiceFeeFen=80000;
const insideTransportFen=0;
const outsideTransportPerKmFen=750;
export const sceneDailyRentPricingDescription='客户主动预约场景换用时，场景车临租日价按该车执行月费乘以1.5除以30后向上取整至100元。主驾日抵扣按签约主驾月费除以30并四舍五入至分。每日补差为场景车临租日价减去主驾日抵扣，最低为0元。';

interface SceneBookingPricing {
 serviceFeeFen:number;
 dailyUpgradeFen:number;
 insideTransportFen:number;
 outsideTransportPerKmFen:number;
 pricingRule?:ScenePricingRule;
 sceneDailyRentFen?:number;
 mainDailyCreditFen?:number;
}

export function sceneDailyRentPrice(sceneMonthlyFen:number){
 const monthly=BigInt(money(sceneMonthlyFen,'sceneMonthlyFen'));
 return Number(((monthly+199999n)/200000n)*10000n);
}

export function sceneDailyRentCatalogPrice(monthlyFeeAmount:unknown){
 return typeof monthlyFeeAmount==='number'&&Number.isSafeInteger(monthlyFeeAmount)&&monthlyFeeAmount>0&&monthlyFeeAmount<=2147483647
  ?sceneDailyRentPrice(monthlyFeeAmount):null;
}

export function sceneBookingPricing(mainMonthlyFen:number,sceneMonthlyFen:number,pricingRule?:ScenePricingRule):SceneBookingPricing{
 money(mainMonthlyFen,'mainMonthlyFen');
 money(sceneMonthlyFen,'sceneMonthlyFen');
 const fixedFees={serviceFeeFen:sceneServiceFeeFen,insideTransportFen,outsideTransportPerKmFen};
 if(pricingRule===sceneDailyRentPricingRule){
  const sceneDailyRentFen=sceneDailyRentPrice(sceneMonthlyFen);
  const mainDailyCreditFen=roundedFen(BigInt(mainMonthlyFen),30n);
  return {...fixedFees,pricingRule,sceneDailyRentFen,mainDailyCreditFen,dailyUpgradeFen:Math.max(0,sceneDailyRentFen-mainDailyCreditFen)};
 }
 if(pricingRule!==undefined)throw new TypeError('pricingRule');
 const difference=BigInt(Math.max(0,sceneMonthlyFen-mainMonthlyFen));
 return {...fixedFees,dailyUpgradeFen:Number(((difference+149999n)/150000n)*5000n)};
}

export function quoteScenario(input: ScenarioPricingInput): ScenarioPrice {
  const fields = ['reason', 'startAt', 'endAt', 'serviceEndAt', 'termsSourceId', 'mainMonthlyFen', 'sceneMonthlyFen',
    'region', 'distanceMeters', 'distanceEvidenceId', 'serviceScope']
  exactKeys(input, [...fields, ...(input.reason === 'CUSTOMER_SCENE' ? ['days', 'pricingRule'] : ['workOrderId'])])
  if (input.serviceScope !== undefined && input.serviceScope !== 'SEGMENT') throw new TypeError('serviceScope')
  instant(input.startAt, 'startAt')
  instant(input.endAt, 'endAt')
  instant(input.serviceEndAt, 'serviceEndAt')
  if (input.endAt <= input.startAt || input.endAt > input.serviceEndAt) throw new RangeError('scenario window')
  money(input.mainMonthlyFen, 'mainMonthlyFen')
  money(input.sceneMonthlyFen, 'sceneMonthlyFen')
  integer(input.distanceMeters, 'distanceMeters')
  source(input.distanceEvidenceId, 'distanceEvidenceId')
  source(input.termsSourceId, 'termsSourceId')
  if (!['INSIDE_OUTER_RING', 'OUTSIDE_OUTER_RING'].includes(input.region)) throw new TypeError('region')
  const price: ScenarioPrice = {
    returnDisposition: input.endAt === input.serviceEndAt ? input.serviceScope === 'SEGMENT' ? 'END_SEGMENT' : 'END_SUBSCRIPTION' : 'RESTORE_MAINCAR',
    serviceEndAt: input.serviceEndAt, termsSourceId: input.termsSourceId,
    serviceFeeFen: 0, dailyUpgradeFen: 0, upgradeFen: 0, transportFen: 0, totalFen: 0
  }
  if (input.reason === 'PROVIDER_REPLACEMENT') {
    source(input.workOrderId, 'workOrderId')
    return price // No published replacement surcharge in this rule version.
  }
  if (input.reason !== 'CUSTOMER_SCENE') throw new TypeError('reason')
  integer(input.days, 'days', 14)
  if (input.days < 3 || input.endAt - input.startAt !== input.days * DAY_MS) throw new RangeError('complete days')
  const fees=sceneBookingPricing(input.mainMonthlyFen,input.sceneMonthlyFen,input.pricingRule)
  if(fees.pricingRule===sceneDailyRentPricingRule){
    price.pricingRule=fees.pricingRule
    price.sceneDailyRentFen=fees.sceneDailyRentFen
    price.mainDailyCreditFen=fees.mainDailyCreditFen
    price.chargeDays=input.days
  }
  price.dailyUpgradeFen=fees.dailyUpgradeFen
  price.upgradeFen=price.dailyUpgradeFen*input.days
  price.serviceFeeFen=fees.serviceFeeFen
  price.transportFen=input.region==='OUTSIDE_OUTER_RING'
    ?roundedFen(BigInt(input.distanceMeters)*BigInt(fees.outsideTransportPerKmFen),1000n)
    :fees.insideTransportFen
  price.totalFen = money(price.serviceFeeFen + price.upgradeFen + price.transportFen, 'totalFen')
  return price
}
