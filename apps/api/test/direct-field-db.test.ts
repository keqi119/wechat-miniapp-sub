import test from 'node:test';
import {sample} from './direct-order-cases';
import {startDirect} from './direct-field-cases';
const opts={skip:process.env.NODE_ENV!=='test'};
test('直订 • 两笔已核清自动建唯一交车任务，指派、Handover Field、微信确认、按实交时刻一次起租',opts,async t=>sample(t,async(h,c,input)=>{
 await startDirect(t.mock.timers,h,c,input);
}));
