import {yuan} from './partner-fixed-rent-model';
import './fixed-adjustment.css';

export function Difference({previous,updated,material=false}:{previous:number;updated:number;material?:boolean}){
 const delta=updated-previous;
 return <div className="c04-totals c04-amounts">
  <div>上次核定整月<strong>{yuan(previous)}</strong></div>
  <div>本次重算整月<strong>{yuan(updated)}</strong></div>
  <div className={delta<0?'decrease':delta>0?'increase':''}>{delta>0?'本单调增':delta<0?'本单调减':'金额不变'}<strong>{yuan(Math.abs(delta))}</strong></div>
  {!material&&<small>{delta>0?'复核通过后仅补付差额。':delta<0?'待双方确认差额及处理方式，未自动抵销。':'仅更正依据，无需付款。'}</small>}
 </div>;
}
