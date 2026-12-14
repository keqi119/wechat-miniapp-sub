const rule='BLIND_BOX_FLEX_30D_V1';
const months=[3,6,12];
function validTier(tier,term){
 return months.includes(term)&&tier?.subscriptionMonths===term&&tier.entitlementDays===term*30&&
  tier.validityMonths===(term===12?15:12)&&tier.daysPerMonth===30&&tier.minimumMonths===3&&
  tier.payment==='MONTHLY_ADVANCE'&&tier.pauseNoticeHours===72&&tier.minimumPauseDays===7;
}
module.exports={rule,months,validTier};
