import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';

type Offer={
 orderId:string;customerId:string;custodyId:string;vehicleId:string;archiveVersionId:string|null;status:string;
 sourceHash:string;source:{vin:string};startsAt:Date;endsAt:Date;
};
type Statement={orderId:string;customerId:string;custodyId:string;sourceHash:string;source:any;billId:string|null};

// The bill covers one physical custody, possibly extended by several signed periods.
// The last period anchors the total. Other periods must not create a second payment link.
export function projectRetentionSettlement(row:Offer,statement:Statement|null){
 if(row.status!=='EFFECTIVE'||!statement)return {settled:false,billId:null};
 const s=statement.source;
 const matches=(term:any)=>term?.confirmationId===row.archiveVersionId&&term?.availabilityEvidenceId===row.sourceHash&&
  term?.vehicleId===row.vehicleId&&term?.startAt===+row.startsAt&&term?.endAt===+row.endsAt;
 ensure(row.archiveVersionId&&statement.orderId===row.orderId&&statement.customerId===row.customerId&&statement.custodyId===row.custodyId&&
  s?.kind==='BLIND_BOX_RETENTION_RENT'&&s.orderId===row.orderId&&s.customerId===row.customerId&&s.custodyId===row.custodyId&&
  s.vehicleId===row.vehicleId&&s.vin===row.source.vin&&canonicalHash(s)===statement.sourceHash&&
  Array.isArray(s.terms)&&s.terms.filter(matches).length===1&&Number.isFinite(s.actualMinutes)&&s.actualMinutes>=0&&
  Number.isSafeInteger(s.amount)&&s.amount>=0&&(s.amount>0?!!statement.billId:statement.billId===null),
  409,'BLIND_BOX_RETENTION_BILL_REVIEW','请核对原车留用确认单与本次结算记录');
 if(!matches(s.terms.at(-1)))return {settled:true,billId:null};
 return {settled:true,billId:statement.billId,statement:{amountFen:s.amount,actualMinutes:s.actualMinutes,termCount:s.terms.length}};
}
