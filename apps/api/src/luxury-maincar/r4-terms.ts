import {z} from 'zod';

const fact=z.string().trim().min(1).max(500).refine(value=>!/[【】{}\u0000-\u0008]|_{3,}/.test(value),'请填写真实资料，不能保留模板占位符');
export const r4Disclosure=z.object({
 insuranceDetails:fact,insuranceReference:fact,explanationReference:fact
}).strict();
export const r4OrderTerms=r4Disclosure.extend({
 platformContact:fact,collectionChannel:fact,refundPayer:fact
});
