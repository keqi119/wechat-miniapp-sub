import {roundedFen} from './pricing-types';
type ExactLine={key:string;kind:string;numerator:string;denominator:string};
export function settlementAmounts(lines:ExactLine[],disputed:string[]){
 let total=0n,previous=0,denominator:bigint|undefined;
 return lines.filter(l=>!disputed.includes(l.key)).map(line=>{
  const d=BigInt(line.denominator),n=BigInt(line.numerator);
  if(d<=0n||denominator!==undefined&&d!==denominator)throw new RangeError('SETTLEMENT_DENOMINATOR');
  denominator=d;total+=n;
  const rounded=roundedFen(total,d),amount=Math.abs(rounded-previous);
  previous=rounded;
  return {...line,amount};
 });
}
