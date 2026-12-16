/** Only these financial subroutes inherit settlement grants under /luxury. */
export function luxuryFinanceRoute(path:string,method:string){
 if(['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/blind-box\/orders\/[^/]+\/maturity\/files\/[^/]+\/?$/.test(path))return true;
 if(['GET','HEAD','POST'].includes(method)&&/^\/admin\/luxury\/blind-box\/orders\/[^/]+\/maturity(?:\/closure)?\/?$/.test(path))return true;
 if(['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/subscriptions\/[^/]+\/confirmation-forms(?:\/[^/]+\/pdf)?\/?$/.test(path))return true;
 if(['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/subscriptions\/[^/]+\/(?:recoveries|customer-charges(?:\/[^/]+\/files\/[^/]+)?)\/?$/.test(path))return true;
 if(method==='POST'&&/^\/admin\/luxury\/subscriptions\/[^/]+\/customer-charges(?:\/[^/]+\/(?:review|resolve|resolve-review|execute))?\/?$/.test(path))return true;
 if(['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/subscriptions\/[^/]+\/segments\/[^/]+\/responsibility(?:\/files\/[^/]+)?\/?$/.test(path))return true;
 if(method==='POST'&&/^\/admin\/luxury\/subscriptions\/[^/]+\/segments\/[^/]+\/responsibility\/(?:propose|review|execute|recheck|payout-record|payout-review)\/?$/.test(path))return true;
 if(['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/subscriptions\/[^/]+\/scenes\/[^/]+\/early-return-finance(?:\/evidence\/[^/]+)?\/?$/.test(path))return true;
 if(method==='POST'&&/^\/admin\/luxury\/subscriptions\/[^/]+\/(?:finance\/recheck|scenes\/[^/]+\/early-return-finance\/(?:propose|review|execute))\/?$/.test(path))return true;
 if(['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/subscriptions\/[^/]+\/finance\/?$/.test(path))return true;
 if(method==='POST'&&/^\/admin\/luxury\/subscriptions\/[^/]+\/(?:settlement-preview|settlements(?:\/[^/]+\/(?:review|execute|resolve|resolve-review))?)\/?$/.test(path))return true;
 return method==='POST'&&/^\/admin\/luxury\/settlements\/[^/]+\/(?:review|execute|payouts|unperformed)\/?$/.test(path)
  ||['GET','HEAD'].includes(method)&&/^\/admin\/luxury\/(?:fulfillment-cases(?:\/[^/]+)?|settlements\/[^/]+\/finance)\/?$/.test(path);
}
