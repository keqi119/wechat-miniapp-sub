const fs=require('node:fs'),path=require('node:path');
const {tabs}=require('../src/utils/tab-navigation');

// Only the luxury build composes the original page definitions into a common
// book. Native routes stay registered for entry links and return from details.
function assemble(root,app){
 const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
 const write=(p,body)=>fs.writeFileSync(path.join(root,p),body);
 const lookup=app.tabBar.list.map(({pagePath,text},i)=>{
  if('/'+pagePath!==tabs[i].path||text!==tabs[i].text)throw Error('Tab config mismatch');
  return pagePath;
 });
 if(lookup.length!==4)throw Error('Check the magazine layout');
 const config={};
 let styles=read('styles/drive.wxss'),templates='';
 lookup.forEach((src,i)=>{
  const code=read(src+'.js');
  if(code.split('Page({').length!==2)throw Error('Expected one controller for '+src);
  write(src.replace(/index$/,'panel.js'),code.replace('Page({','module.exports=()=>({'));
  const template=read(src+'.wxml').replace(/((?:bind|catch):?\w+)="(\w+)"/g,(all,binding,name)=>
   /^(coverStart|touchStart)$/.test(name)?all:binding+'="t'+i+'_'+name+'"');
  templates+='<template name="t'+i+'">\n'+template+'\n</template>\n';
  styles+='\n'+read(src+'.wxss').replace('@import "../../styles/drive.wxss";','');
  Object.assign(config,JSON.parse(read(src+'.json')).usingComponents);
 });
 write('utils/tab-views.wxml',templates);
 const panels=lookup.map(src=>"require('../../"+src.replace(/index$/,'panel')+"')").join(',');
 const stage=fs.readFileSync(path.join(__dirname,'tab-stage.wxml'),'utf8');
 const motion=fs.readFileSync(path.join(__dirname,'tab-stage.wxss'),'utf8');
 lookup.forEach((src,i)=>{
  const entry=JSON.parse(read(src+'.json'));
  write(src+'.json',JSON.stringify({...entry,usingComponents:config,disableScroll:true,enablePullDownRefresh:false}));
  write(src+'.js',"const {makeStage}=require('../../utils/tab-stage');\n"+
   "const {navigation}=require('../../utils/tab-navigation');\n"+
   "const {loadSession}=require('../../utils/page');\n"+
   "Page(makeStage("+i+",["+panels+"],navigation,loadSession));\n");
  write(src+'.wxml',stage);
  write(src+'.wxss',i?'@import "../home/index.wxss";\n.tab-stage{background:#070809}\n':styles+'\n'+motion);
 });
 const helper='utils/page.js',before=read(helper);
 // The shared page helper normally only accepts /pages/. Keep this exception
 // scoped to the registered luxury exchange destinations.
 const allowedSubpages=['request','review','settlement','months','guide','stay'].map(name=>name+'/index');
 const registry=app.subPackages.find(p=>p.root==='exchange')?.pages||[];
 if(!allowedSubpages.every(p=>registry.includes(p)))throw Error('Missing exchange page');
 const routes=JSON.stringify(allowedSubpages.map(p=>'/exchange/'+p));
 const guard="typeof url !== 'string' || !url.startsWith('/pages/')";
 const accept=guard.replace("!url.startsWith('/pages/')","(!url.startsWith('/pages/') && !"+routes+".includes(url.split('?')[0]))");
 const target="  const method = tabs.includes(path) ? 'switchTab' : 'navigateTo';";
 const fallback="    fail() {\n      wx.showToast({ title: '页面暂时无法打开'";
 if(before.split(guard).length!==2||before.split(target).length!==2||before.split(fallback).length!==2)throw Error('Review tab route fallback');
 write(helper,before.replace(guard,accept).replace(target,"  const {navigation}=require('./tab-navigation');\n  if(navigation.open(path))return;\n"+target)
  .replace(fallback,"    fail() {\n      if(method==='switchTab')navigation.cancelReturn();\n      wx.showToast({ title: '页面暂时无法打开'"));
}
module.exports={assemble};
