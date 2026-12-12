import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SimpleAgreementService} from '../src/partners/simple-agreements';

test('partner agreement versions expose only signing status for the exact task and retain deletion protection',async()=>{
 const parent={id:'agreement',ownerId:'owner',status:'DRAFT',currentVersionId:null};
 const actor={id:'actor',role:'OPERATIONS' as const,authVersion:1};
 const selected:any[]=[];
 const tx={
  adminUser:{findUnique:async()=>({...actor,active:true})},
  vehicleOwner:{findUnique:async()=>({id:parent.ownerId})},
  partnerAgreement:{findMany:async()=>[parent]},
  partnerAgreementVersion:{findMany:async(query:any)=>{
   selected.push(query.include.electronicTask.select);
   return [
    {id:'v2',status:'DRAFT',executionMode:'ELECTRONIC',fileIds:[],electronicTask:{status:'SIGNING',providerContractId:'private'},sealGrants:[]},
    {id:'v1',status:'DRAFT',executionMode:'ELECTRONIC',fileIds:[],electronicTask:null,sealGrants:[]},
   ];
  }},
  storedFile:{findMany:async()=>[]},
 };
 const [agreement]=await new SimpleAgreementService().agreements(tx,actor,parent.ownerId);
 assert.deepEqual(selected,[{status:true}]);
 const [v2,v1]=agreement.versions;
 assert.equal(v2.id,'v2');
 assert.equal(v2.signingTaskStatus,'SIGNING');
 assert.equal(v2.allowedActions.discard,false);
 assert.equal(v1.signingTaskStatus,null);
 assert.equal(v1.allowedActions.discard,true);
 assert.equal('electronicTask' in v2,false);
 assert.equal(JSON.stringify(agreement).includes('providerContractId'),false);
});
