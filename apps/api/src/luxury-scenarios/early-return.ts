import {ensure} from '../common/errors';
export function earlyReturnScenarioPrice(i:{actualStartAt:number;actualReturnAt:number;confirmedDays:number;dailyUpgradeFen:number;confirmedTransportFen:number;performedTransportFen:number}){
 ensure([i.actualStartAt,i.actualReturnAt,i.confirmedDays,i.dailyUpgradeFen,i.confirmedTransportFen,i.performedTransportFen].every(Number.isSafeInteger)&&i.actualReturnAt>i.actualStartAt&&i.confirmedDays>=3&&i.confirmedDays<=14&&i.dailyUpgradeFen>=0&&i.confirmedTransportFen>=0&&i.performedTransportFen>=0&&i.performedTransportFen<=i.confirmedTransportFen,409,'SCENE_EARLY_RETURN_SOURCE');
 const occupiedDays=Math.ceil((i.actualReturnAt-i.actualStartAt)/86400000);
 ensure(occupiedDays<=i.confirmedDays,409,'SCENE_EARLY_RETURN_SOURCE','超过正常预约期间须另核已签延期及迟还');
 const chargedDays=Math.min(i.confirmedDays,Math.max(3,occupiedDays)),serviceFeeFen=80000,upgradeFen=chargedDays*i.dailyUpgradeFen,transportFen=i.performedTransportFen,totalFen=serviceFeeFen+upgradeFen+transportFen;
 ensure(Number.isSafeInteger(totalFen)&&totalFen<=2147483647,409,'SCENE_AMOUNT_OVERFLOW');
 return {chargedDays,serviceFeeFen,upgradeFen,transportFen,totalFen};
}
