import test from 'node:test';import assert from 'node:assert/strict';
import {verifiedCommitmentCredits} from '../src/luxury-subscription/finance';
import {canonicalHash} from '../src/customers/types';
const sample=()=>{
 const physical={physical:{segmentId:'s',segmentSnapshotHash:'sh',startedMonths:1},bills:[{id:'b1',amount:3000000,sequence:1},{id:'b2',amount:3000000,sequence:2}]};
 const source={physical,physicalHash:canonicalHash(physical),amounts:{chargedMonths:1,commitmentCreditAmount:500000},reductions:[{billId:'b1',amount:500000,commitmentCreditAmount:500000},{billId:'b2',amount:3000000,commitmentCreditAmount:0}]},sourceHash=canonicalHash(source);
 const rs={billId:'b1',segmentId:'s',amount:500000,refs:{responsibilitySettlementId:'r',settlementHash:sourceHash}};
 const row={id:'r',orderId:'o',customerId:'c',segmentId:'s',status:'EXECUTED',reviewedAt:new Date(),reviewedBy:'reviewer',customerConfirmedAt:new Date(),executedAt:new Date(),source,sourceHash,segment:{id:'s',snapshotHash:'sh',chargedMonths:1}};
 const bills=[{id:'b1',orderId:'o',customerId:'c',type:'SUBSCRIPTION',luxurySegmentId:'s',amount:3000000,sequence:1,segmentReductions:[{id:'red',source:rs,sourceHash:canonicalHash(rs),amount:500000}]},{id:'b2',orderId:'o',customerId:'c',type:'SUBSCRIPTION',luxurySegmentId:'s',amount:3000000,sequence:2,segmentReductions:[]}];return{row,bills};
};
test('confirmed relief of a consumed service month offsets minimum obligation without posing as paid rent',()=>{
 const {row,bills}=sample();assert.equal(verifiedCommitmentCredits([row],bills).commitmentCreditAmount,500000);
});
test('future unperformed-month refunds cannot reduce minimum paid commitment',()=>{
 const {row,bills}=sample();row.source.reductions[1].commitmentCreditAmount=1;row.source.amounts.commitmentCreditAmount++;row.sourceHash=canonicalHash(row.source);
 bills[0].segmentReductions[0].source.refs.settlementHash=row.sourceHash;bills[0].segmentReductions[0].sourceHash=canonicalHash(bills[0].segmentReductions[0].source);
 assert.throws(()=>verifiedCommitmentCredits([row],bills));
});
