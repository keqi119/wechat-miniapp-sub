import assert from 'node:assert/strict';
import {command} from './seven-module-journey-fixtures';
import {orders,ops,configure,selection,optionRoute} from './direct-order-cases';

export async function submitOne(h:any,c:any,input:any){
 await configure(h);
 const view=await h.get(optionRoute(input),c);
 assert.equal(view.canSubmit,true);
 const placed=await h.post(orders,selection(input,view),c);
 const root=ops+'/'+placed.id,customer=orders+'/'+placed.id;
 const review=await h.get(root),qs=await h.get('/admin/customers/'+c.id+'/qualifications');
 const data={...command(placed.revision),decision:'APPROVED',customerPresented:true,band:'GE750',identityChecked:true,
  drivingQualificationChecked:true,insuranceChecked:true,profileHash:qs.profileHash,qualificationRevision:0,
  qualification:{identityFileIds:[c.id+'-identityFront',c.id+'-identityBack'],drivingLicenseFileIds:[c.id+'-drivingLicense'],
   identityLongTerm:true,drivingLicenseLongTerm:true},
  customerAddress:'隔离演练用合成地址',handoverArrangement:'计划'+placedDay(input)+'于合成测试交付中心交付',
  disclosures:{platformContact:'合成平台联系方式',collectionChannel:'合成代收渠道',refundPayer:'合成退款方',insuranceDetails:'合成主驾保险',insuranceReference:'保险凭证-M',explanationReference:'合成说明记录-M'}};
 return {placed,data,root,customer,review,view};
}
const placedDay=(i:any)=>i.requestedStartDate;
