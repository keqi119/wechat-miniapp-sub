import assert from 'node:assert/strict';
import test from 'node:test';
import {draftSummary,drawVisibility,checkGroups,stockSummary} from './luxury/draw-readiness.ts';

test('抽卡 · 年款和文书按已选数量核对，未知数量不能报零或通过',()=>{
 const selection={selectedYears:4,totalYears:4,selectedDocuments:0,requiredDocuments:8};
 assert.equal(draftSummary(selection),'年款 4/4 · 文书 0/8');
 assert.equal(draftSummary({...selection,selectedYears:0,totalYears:14}),'年款 0/14 · 文书 0/8');
 assert.equal(draftSummary({...selection,totalYears:0,selectedYears:0}),'车池为空 · 文书 0/8');
 assert.equal(draftSummary(undefined),'草稿待核实');
 assert.equal(draftSummary({...selection,selectedYears:5}),'草稿待核实');
 assert.equal(draftSummary({...selection,selectedDocuments:0.5}),'草稿待核实');
 assert.equal(draftSummary({...selection,requiredDocuments:0}),'草稿待核实');
});

test('抽卡 · 草稿、停用、平台目录开关、运营下架、交易关闭和客户可见性分别判断',()=>{
 const config={gates:{catalog:false,transactions:false},published:false,suspended:false,listed:false};
 assert.equal(drawVisibility(config).detail,'暂无发布版本');
 assert.equal(drawVisibility({...config,suspended:true}).detail,'可在套餐版本中恢复');
 const current={...config,published:true};
 assert.equal(drawVisibility(current).detail,'抽卡目录未开放');
 assert.match(drawVisibility({...current,manualOff:true}).detail,/抽卡目录未开放/);
 assert.equal(drawVisibility({...current,manualOff:true}).title,'人工下架');
 assert.equal(drawVisibility({...current,gates:undefined,manualOff:true}).detail,'可手动上架');
 const visible={...current,gates:{catalog:true,transactions:false},listed:true};
 assert.equal(drawVisibility({...visible,canApply:false}).detail,'抽卡交易未开放');
 assert.equal(drawVisibility({...visible,gates:undefined,canApply:false}).detail,'申请入口待核对');
 assert.equal(drawVisibility({...visible,gates:{catalog:true,transactions:true},canApply:true}).detail,'可申请');
 assert.equal(drawVisibility({...visible,listed:undefined}).title,'待核实');
 assert.equal(drawVisibility({...current,listed:true,canApply:true}).title,'待核实');
 assert.equal(drawVisibility({...visible,manualOff:true}).title,'待核实');
 assert.equal(drawVisibility({...visible,canApply:true}).title,'待核实');
 assert.equal(drawVisibility({...visible,listed:false}).detail,'核对商品版本及展示设置');
});

test('抽卡 · 重复缺项按处理入口归类，须知与签署文书分开，改动后不沿用旧结果',()=>{
 const problems=[
  {code:'DOCUMENT_APPROVAL_REQUIRED',documentRole:'subscription' as const},
  {code:'DOCUMENT_APPROVAL_REQUIRED',documentRole:'allocation' as const},
  {code:'DRAW_NOTICE_REQUIRED'},{code:'POOL_MAPPING_REQUIRED'},{code:'DESIGNATED_MODEL_INVALID'},
  {code:'DRAW_MILEAGE'},{code:'LAUNCH_PRICE_MISMATCH'},{code:'UNRECOGNIZED_RULE'},
 ];
 assert.deepEqual(checkGroups(problems,false),{pricing:2,supply:2,rules:2,notice:1,other:1});
 assert.deepEqual(checkGroups(problems,true),{pricing:0,supply:0,rules:0,notice:0,other:0});
});

test('抽卡 · 车池范围与实车可用数分别显示，未核实库存不按无车处理',()=>{
 assert.equal(stockSummary(2,false),'可随机抽取 2 台');
 assert.equal(stockSummary(0,false),'核对时无可抽车辆');
 assert.equal(stockSummary(undefined,false),'库存待核实');
 assert.equal(stockSummary(2,true),'车池保存后核对库存');
});
