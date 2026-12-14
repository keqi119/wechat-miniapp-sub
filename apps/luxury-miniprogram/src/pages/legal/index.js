const services=require('../../services/index');
const {load}=require('../../utils/page');
const {notice,creditType,published,getNotice}=require('../../services/luxury-notice');
const ordinary=['luxury-draw-application','privacy','terms','mileage-pack','owner-rental-contract','owner-data-sharing'];
function resolveType(type){
  if(type==='application'||type===notice.type)return notice.type;
  if(type==='credit-verification'||type===creditType)return creditType;
  return ordinary.includes(type)?type:'terms';
}
Page({
  data:{loading:true,error:'',title:'协议',intro:'',paragraphs:[],chapters:[],version:'',isNotice:false},
  onLoad(options={}){
    this.preview=options.preview||'';
    this.local=!this.preview && options.luxuryNoticePreview==='1';
    this.type=resolveType(options.type);
    return this.reload();
  },
  reload(){
    return load(this,async()=>{
      const application=!this.preview&&this.type===notice.type;
      const remote=this.preview?services.getLegalPreview(this.preview):this.local?null:
        application?await getNotice(services):await services.getLegal(this.type);
      const local=this.local||(application&&remote===null);
      const doc=local?notice:remote;
      const dedicated=[notice.type,creditType,'luxury-draw-application'].includes(this.type);
      if(!local && (!doc?.id || !Number.isInteger(doc.version) || doc.version<1 ||
         typeof doc.content!=='string' || !doc.content.trim() ||
         (!this.preview && (doc.type!==this.type || (dedicated&&!published(doc,this.type)))))){
        throw Error('当前版本暂不可用，请返回重新读取。');
      }
      wx.setNavigationBarTitle({title:doc.title});
      const paragraphs=doc.content.replace(/\r\n/g,'\n').split(/\n[\t ]*\n/);
      // Split only our known text, without reformatting signed or edited documents.
      const isNotice=doc.content===notice.content && doc.title===notice.title;
      const chapters=isNotice?paragraphs.map(text=>{
        const split=text.indexOf('\n');
        return {heading:text.slice(0,split),body:text.slice(split+1)};
      }):[];
      return {title:doc.title,intro:local?'规则预览 · 正式须知发布后方可确认申请':'文档版本 '+doc.version,
        version:doc.version||'',paragraphs,chapters,isNotice};
    },{clearOnError:['paragraphs','intro','chapters']});
  },
});
