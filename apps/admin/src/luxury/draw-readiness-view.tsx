import {GuidanceLink} from '../guidance-link';
import {workbenchRuleHref} from '../luxury-product-workbench-model';
import type {PackageDetail,PoolRow} from './blind-box-model';
import {checkGroups,stockSummary} from './draw-readiness';

type Props={
 checks:PackageDetail['publishChecks'];rows:PoolRow[];pool?:PackageDetail['pool'];dirty:boolean;writable:boolean;
 required:number;selected:number;fillable:number;
 onOpen:(tab:'supply'|'rules'|'pricing'|'preview')=>void;
};

function samePool(a:PoolRow[],b:PoolRow[]){
 return a.length===b.length&&a.every((row,i)=>row.modelId===b[i].modelId&&row.year===b[i].year&&
  row.reference===b[i].reference&&row.designated===b[i].designated&&row.random===b[i].random);
}

export function DrawReadiness({checks,rows,pool,dirty,writable,required,selected,fillable,onOpen}:Props){
 const {pricing,supply,rules,notice,other}=checkGroups(checks.blockers,dirty);
 const changed=!!pool&&!samePool(rows,pool.rows);
 const stock=stockSummary(pool?.randomAvailable,changed);
 const chosen=rows.filter(r=>r.modelId).length;
 const open=(to:Parameters<Props['onOpen']>[0],label:string)=>
  <button type="button" className="text-button" onClick={()=>onOpen(to)}>{label}</button>;
 return <section className="lc-draw-checks" aria-label="套餐发布核对">
  <div>
   <strong>车池</strong>
   <span>{pool?'已选 '+chosen+'/'+rows.length+' 条年款':'年款待核实'}</span>
   <span className={pool?.randomAvailable===0&&!changed?'lc-draw-attention':undefined}>{stock}</span>
   {supply>0&&<span className="lc-draw-attention">{supply} 项待处理</span>}
   {open('supply','核对车池')}
  </div>
  <div>
   <strong>签署文书</strong><span>已选 {selected}/{required}</span>
   {fillable>0?<span>{fillable} 份{writable?'可直接填入':'有唯一匹配'}</span>:
    rules>0&&<span className="lc-draw-attention">{rules} 项待核对</span>}
   {open('rules',writable&&selected<required?'去关联文书':'核对文书')}
  </div>
  <div>
   <strong>发布</strong>
   {dirty?<span>保存后重新核对</span>:<>
    {checks.canPublish?<span>已通过发布核对</span>:
     <span className="lc-draw-attention">{checks.blockers.length?checks.blockers.length+' 项未通过':'待核实'}</span>}
    {pricing>0&&open('pricing','核对定价与里程')}
    {notice>0&&<GuidanceLink href={workbenchRuleHref('luxury-draw-application')}>核对抽卡须知</GuidanceLink>}
    {(other>0||checks.blockers.length>0)&&open('preview','查看明细')}
   </>}
  </div>
 </section>;
}
