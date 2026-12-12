import {luxuryContractTemplateReadiness} from './contracts';

/** Configuration evidence only: neither publication nor this endpoint opens signing. */
export async function luxuryImplementationReadiness(tx:any){
 const [contractTemplate,policy]=await Promise.all([
  luxuryContractTemplateReadiness(tx),
  tx.legalDocument.findFirst({where:{type:'usage-policy-luxury-quarter-v1',status:'PUBLISHED',confirmedAt:{not:null},confirmedBy:{not:null}},orderBy:{version:'desc'}}),
 ]);
 const quarterlyPolicy={published:!!policy,validation:'PER_APPLICATION',...(policy?{document:{id:policy.id,version:policy.version}}:{})};
 return {canCreateOrders:false,contractTemplate,quarterlyPolicy,blockers:[
  ...contractTemplate.blockers,
  ...(!policy?[{code:'LUXURY_USAGE_POLICY_UNPUBLISHED',message:'季度里程规则须经审核发布。'}]:[]),
  {code:'LUXURY_CONTRACT_PIPELINE_PENDING',message:'豪车合同与合作授权来源尚未完成签署链路核验，暂不能建立正式订单。'},
 ]};
}
