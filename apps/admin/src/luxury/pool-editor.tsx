import {Fragment,useMemo,useState} from 'react';
import {replacePoolYear,type PoolView,type PoolRow,type PoolTarget,type PoolChoice} from './blind-box-model';
import './pool-editor.css';

type Props={pool:PoolView;rows:PoolRow[];disabled:boolean;dirty:boolean;
 onChange:(rows:PoolRow[])=>void;onMove:(row:PoolRow,target:PoolTarget,keep:boolean)=>Promise<void>};
const fullName=(v:PoolChoice)=>v.brand+' '+v.name+' '+v.year+' 款';
const shortDate=(s:string)=>new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const matchText=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLowerCase();

export function PoolEditor({pool,rows,disabled,dirty,onChange,onMove}:Props){
 const [adding,setAdding]=useState(false);
 const [query,setQuery]=useState('');
 const [selection,setSelection]=useState<string[]>([]);
 const [move,setMove]=useState<{id:string;keep:boolean}>();
 const [last,setLast]=useState<{index:number;row:PoolRow}>();
 const [filter,setFilter]=useState('all');
 const modelById=useMemo(()=>new Map(pool.choices.map(v=>[v.modelId,v])),[pool.choices]);
 const assigned=new Set(rows.flatMap(r=>r.modelId?[r.modelId]:[]));
 const pending=rows.filter(r=>!r.modelId||modelById.get(r.modelId)?.year!==r.year);
 const eligible=rows.filter(r=>r.random&&r.modelId&&modelById.get(r.modelId)?.year===r.year);
 const availability=eligible.map(r=>modelById.get(r.modelId!)!.available);
 const total=availability.some(n=>n==null)?null:availability.reduce<number>((n,x)=>n+(x??0),0);
 const target=pool.otherDraft;
 const matches=pool.choices.filter(v=>!assigned.has(v.modelId)&&matchText(fullName(v)).includes(matchText(query)));
 const checked=pool.choices.filter(v=>!assigned.has(v.modelId)&&selection.includes(v.modelId));
 const overflow=rows.length+checked.length>100;
 const apply=(next:PoolRow[])=>{onChange(next);setMove(undefined);setLast(undefined);};
 const update=(index:number,value:PoolRow)=>apply(rows.map((r,i)=>i===index?value:r));
 function add(){
  if(!checked.length||overflow||disabled)return;
  apply([...rows,...checked.map(v=>({modelId:v.modelId,year:v.year,random:true,designated:false}))]);
  setSelection([]);setQuery('');setAdding(false);setFilter('all');
 }
 return <div className="draw-pool">
  <div className="draw-pool-summary">
   <div><strong>{rows.length}</strong> 条车型年款</div><div>随机抽取 <b>{rows.filter(r=>r.random).length}</b></div>
   <div>付费指定 <b>{rows.filter(r=>r.designated).length}</b></div>
   <div>随机可用 <b>{total===null?'保存后核验':total+' 台'}</b></div>
   {!disabled&&<button type="button" className="button" aria-expanded={adding} onClick={()=>setAdding(!adding)}>{adding?'收起车型档案':'从车型档案新增'}</button>}
  </div>
  <p className="draw-pool-note">库存按 {shortDate(pool.checkedAt)} 至 {shortDate(pool.through)} 核验，实际抽取须按预约时段重新查车。指定范围可跨包选择。</p>
  {adding&&!disabled&&<div className="draw-pool-picker">
   <input type="search" placeholder="输入品牌、车型或年款" aria-label="搜索车型档案" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
   <div className="draw-pool-options">{matches.length?matches.map(v=><label key={v.modelId}>
    <input type="checkbox" aria-label={fullName(v)} checked={selection.includes(v.modelId)} onChange={e=>setSelection(e.target.checked?[...selection,v.modelId]:selection.filter(id=>id!==v.modelId))}/>
    {fullName(v)}<small>登记 {v.registered} 台</small></label>):<span>没有其他匹配档案，请检查车型和年款。</span>}</div>
   <div className="luxury-workbench-row-actions">
    <button type="button" className="button primary" disabled={!checked.length||overflow} onClick={add}>加入 {checked.length} 条年款</button>
    <button type="button" className="button" onClick={()=>{setSelection([]);setQuery('');setAdding(false);}}>取消</button>
    <span>{overflow?'每个车池最多 100 条，请减少勾选。':'新加入的年款默认只参加随机抽取，可在下方单独调整。'}</span>
   </div>
  </div>}
  <div className="draw-pool-controls">
   <label>显示 <select aria-label="筛选车池" value={filter} onChange={e=>setFilter(e.target.value)}>
    <option value="all">全部年款</option><option value="missing">待关联档案（{pending.length}）</option>
    <option value="random">允许随机</option><option value="designated">允许指定</option><option value="empty">暂无可用库存</option>
   </select></label>
   {last&&!disabled?<span role="status">已从草稿移除 1 条，档案和实车保留。<button type="button" className="button" onClick={()=>apply([...rows.slice(0,last.index),last.row,...rows.slice(last.index)])}>撤销移除</button></span>:
    <small>{disabled?'已发布版本保留原车池。':!target?'跨包移动前，请先在另一套餐建立新版草稿。':'移动将同时保存两份草稿。'}</small>}
  </div>
  <div className="draw-pool-table"><table aria-label="车池车型及库存">
   <thead><tr><th>车型</th><th>适用年款与档案</th><th>登记实车</th><th>可用库存</th><th>随机抽取</th><th>付费指定</th><th>操作</th></tr></thead>
   <tbody>{rows.map((row,index)=>{
    const current=row.modelId?modelById.get(row.modelId):undefined;
    const linked=!!current&&current.year===row.year;
    if(filter==='missing'&&linked||filter==='empty'&&(!linked||current?.available!==0)||
     filter==='random'&&!row.random||filter==='designated'&&!row.designated)return null;
    const template=pool.templates.find(t=>t.reference===row.reference);
    const title=current?current.brand+' '+current.name:template?template.brand+' '+template.label:'档案待核对';
    const choices=pool.choices.filter(v=>v.groupKey===(current?.groupKey??template?.groupKey)&&(!assigned.has(v.modelId)||v.modelId===row.modelId));
    const active=move&&move.id===row.modelId&&target;
    return <Fragment key={row.modelId??'t'+row.reference}>
     <tr>
      <th scope="row">{title}{!linked?<small>待关联 · {row.year} 款</small>:!row.random&&!row.designated?<small>未启用</small>:current?.scarce?<small>稀缺</small>:null}</th>
      <td>{disabled?row.year+' 款':<select value={linked?row.modelId!:''} aria-label={title+' '+row.year+' 款 · 选择档案'}
       onChange={event=>{
        const chosen=choices.find(v=>v.modelId===event.target.value);
        if(chosen)update(index,replacePoolYear(row,chosen,rows.filter(r=>r!==row)));
       }}>
       {!linked&&<option value="" disabled>{choices.length?'选择准确年款':'暂无档案'}</option>}
       {choices.map(v=><option key={v.modelId} value={v.modelId}>{v.year} 款 · {v.name} · {v.registered} 台</option>)}
      </select>}</td>
      <td>{linked?current!.registered+' 台':'—'}</td>
      <td>{!linked?'—':current!.available===null?'保存后核验':current!.available+' 台'}</td>
      <td><input type="checkbox" aria-label="随机抽取" checked={row.random} disabled={disabled} onChange={e=>update(index,{...row,random:e.target.checked})}/></td>
      <td><input type="checkbox" aria-label="付费指定" checked={row.designated} disabled={disabled||!!current&&!current.designatedEligible&&!row.designated}
       onChange={e=>update(index,{...row,designated:e.target.checked})}/>{current&&!current.designatedEligible?<small>需核价</small>:null}</td>
      <td>{disabled?'只读':<div className="draw-pool-links">
       {target&&linked&&row.random&&<button type="button" title={dirty?'请先保存当前草稿':'移至'+target.name} disabled={dirty} onClick={()=>setMove({id:row.modelId!,keep:row.designated})}>移动</button>}
       <button type="button" onClick={()=>{apply(rows.filter(r=>r!==row));setLast({index,row});}}>移除</button></div>}</td>
     </tr>
     {active&&move&&!disabled&&<tr><td colSpan={7}><div className="draw-pool-controls">
      <span>将 {title} {row.year} 款的随机资格转入「{active.name}」草稿</span>
      {row.designated&&<label><input type="checkbox" checked={move.keep} onChange={e=>setMove({...move,keep:e.target.checked})}/>保留本包付费指定</label>}
      <button className="button" type="button" onClick={()=>setMove(undefined)}>取消</button>
      <button className="button primary" disabled={dirty} type="button" onClick={()=>void onMove(row,active,move.keep)}>确认移动并保存两份草稿</button>
     </div></td></tr>}
    </Fragment>;
   })}</tbody>
  </table></div>
  {!rows.length&&<p>请从车型档案加入至少一个可随机抽取的年款。</p>}
 </div>;
}
