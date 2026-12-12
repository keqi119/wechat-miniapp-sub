interface CustomerScenarioState{
 closed:boolean;confirmed:boolean;outboundStatus:string;pending:boolean;sameOwner:boolean;expired:boolean;
 pendingAmendment:boolean;returnAvailable:boolean;naturalExpiry:boolean;
}
export function customerScenarioActions(state:CustomerScenarioState){
 const availableActions:string[]=[],blockers:{code:string;message:string}[]=[];
 if(!state.closed&&!state.naturalExpiry){
  if(state.pending){
   if(state.expired)blockers.push({code:'SCENE_QUOTE_EXPIRED',message:'报价已过期，请等待运营重新报价'});
   if(!state.sameOwner)blockers.push({code:'SCENE_PARTY_SCOPE_REQUIRED',message:'当前出租方组合需重新安排签署'});
   if(!blockers.length)availableActions.push('CONFIRM');
  }
  if(!state.confirmed&&['DRAFT','AWAITING_CONFIRMATION'].includes(state.outboundStatus))availableActions.push('CANCEL');
  if(state.pendingAmendment)blockers.push({code:'SCENE_AMENDMENT_PENDING',message:'补充约定办理中，恢复交接暂缓'});
  else if(state.returnAvailable)availableActions.push('CONFIRM_RETURN');
 }
 return {availableActions,blockers};
}
