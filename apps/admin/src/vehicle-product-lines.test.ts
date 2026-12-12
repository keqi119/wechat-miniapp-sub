import test from 'node:test';
import assert from 'node:assert/strict';
import {vehicleProductLine,vehicleProductVersions} from './vehicle-product-lines.ts';
test('product line uses the declared business kind, never price or vehicle fuel',()=>{
 assert.equal(vehicleProductLine({businessKind:'LUXURY_MAINCAR'}),'LUXURY_MAINCAR');
 assert.equal(vehicleProductLine({businessKind:'STANDARD_SUBSCRIPTION'}),'STANDARD_SUBSCRIPTION');
 assert.equal(vehicleProductLine({businessKind:'LUXURY_LEGACY'}),'UNCLASSIFIED');
 assert.equal(vehicleProductLine({}),'UNCLASSIFIED');
});
test('new slots offer only published versions in this business and this real vehicle or model scope',()=>{
 const versions=[{id:'ev',status:'PUBLISHED',businessKind:'STANDARD_SUBSCRIPTION',vehicleIds:['car'],modelDefinitionIds:[]},{id:'main',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',vehicleIds:[],modelDefinitionIds:['model']},{id:'other',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',vehicleIds:['other-car'],modelDefinitionIds:[]},{id:'draft',status:'DRAFT',businessKind:'LUXURY_MAINCAR',vehicleIds:['car'],modelDefinitionIds:[]}];
 assert.deepEqual(vehicleProductVersions(versions,'LUXURY_MAINCAR',{id:'car',modelDefinitionId:'model'}).map(v=>v.id),['main']);
 assert.deepEqual(vehicleProductVersions(versions,'STANDARD_SUBSCRIPTION',{id:'car',modelDefinitionId:'model'}).map(v=>v.id),['ev']);
 assert.deepEqual(vehicleProductVersions(versions,'LUXURY_MAINCAR',{id:'car'}),[]);
});
