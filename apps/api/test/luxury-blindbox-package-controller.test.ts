import {missingDocuments} from './private-documents';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LuxuryBlindBoxPackageController} from '../src/luxury-blindbox/package-controller';

function fixture(role='OPERATIONS',expiresAt=new Date('2099-01-01')){
 const admin={id:'operator',role,authVersion:2,active:true};
 const session={id:'admin-session',adminId:admin.id,authVersion:2,expiresAt};
 let packageReads=0;
 const tx={
  adminUser:{findUnique:async()=>admin},
  adminSession:{findUnique:async()=>session},
  luxuryBlindBoxPackageVersion:{findMany:async()=>{packageReads+=1;return [];}},
 };
 const controller=new LuxuryBlindBoxPackageController({serial:(operation:any)=>operation(tx)} as any);
 return {controller,request:{admin,session:{id:session.id}},packageReads:()=>packageReads};
}
const isError=(code:string)=>(error:any)=>error.getResponse?.().error?.code===code;

test('authorized staff can see two unconfigured launch products without inferred bindings',{skip:missingDocuments('launch')},async()=>{
 const {controller,request}=fixture();
 const {items}=await controller.list(request);
 assert.deepEqual(items.map(row=>[row.key,Number.isSafeInteger(row.launch.monthlyFen)&&row.launch.monthlyFen>0,row.draft,row.published]),[
  ['PERFORMANCE',true,null,null],['BUSINESS',true,null,null],
 ]);
});

test('package list and draft routes reject expired or unauthorized staff before accessing package data',async()=>{
 const expired=fixture('OPERATIONS',new Date(0));
 await assert.rejects(expired.controller.list(expired.request),isError('SESSION_EXPIRED'));
 assert.equal(expired.packageReads(),0);
 const finance=fixture('FINANCE');
 await assert.rejects(finance.controller.list(finance.request),isError('FORBIDDEN'));
 await assert.rejects(finance.controller.create('PERFORMANCE',{idempotencyKey:'test-draft-request',revision:0,baseVersionId:null},finance.request),isError('FORBIDDEN'));
 for(const op of ['suspend','resume'] as const){
  await assert.rejects(expired.controller[op]('BUSINESS','pv',{},expired.request),isError('SESSION_EXPIRED'));
  await assert.rejects(finance.controller[op]('BUSINESS','pv',{},finance.request),isError('FORBIDDEN'));
 }
 assert.equal(finance.packageReads(),0);
});
