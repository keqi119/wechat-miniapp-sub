const {presentationFor,featureFor}=require('../../services/vehicle-presentation');
Component({
 properties:{models:{type:Array,value:[]},fallback:{type:String,value:''},compact:{type:Boolean,value:false},exhibition:{type:Boolean,value:false},multiAngle:{type:Boolean,value:false}},
 data:{source:null,illustration:'',angle:'side',failed:false,frontFailed:false,reference:''},
 observers:{
  'models,fallback'(models,fallback){
   if(!fallback && models?.length===1)fallback=models[0].reference;
   const reference=typeof fallback==='string' && fallback.trim()===fallback &&
    /^https:\/\/api\.evsub\.ndacar\.com\/api\/public\/media\/[A-Za-z0-9_-]{1,200}$/.test(fallback)?fallback:'';
   this.setData({source:presentationFor(models),illustration:featureFor?.(models)?.cover||'',reference,angle:'side',failed:false,frontFailed:false});
  }
 },
 methods:{
  selectAngle(event){
   const angle=event.currentTarget.dataset.angle;
   if(!this.data.multiAngle || !this.data.source?.frontPoster || this.data.frontFailed)return;
   if((angle==='side'||angle==='front') && angle!==this.data.angle)this.setData({angle,failed:false});
  },
  failed(event){
   const {source,angle,exhibition,reference}=this.data;
   const src=event.currentTarget.dataset.src;
   if(src && src===this.data.illustration){this.setData({illustration:''});return;}
   if(src && src===reference){this.setData({reference:''});return;}
   if(!source || !src)return;
   if(angle==='front'){
    if(src===source.frontPoster)this.setData({angle:'side',frontFailed:true,failed:false});
   }else if(src===(exhibition ? source.stagePoster : source.poster))this.setData({failed:true});
  }
 }
});
