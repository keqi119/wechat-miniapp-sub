import type {ReactNode} from 'react';
import {api} from './core';
import {routeAllowed} from './modules/navigation';
import {processHref,rememberProcessPosition} from './process-navigation';
import './guidance-link.css';

export {resourceHref} from './modules/navigation';

/** Explicit guidance destinations retain process context and existing access checks. */
export function GuidanceLink({href,children}:{href:string;children:ReactNode}){
 const user=api.session?.user,route=href.split('?')[0].slice(1);
 if(!href.startsWith('#')||!routeAllowed(route,user?.role,user?.permissions||[],user?.partnerCapabilities||[]))return <>{children}</>;
 const target=typeof window==='undefined'?href:processHref(href,window.location.hash);
 return <a className="guidance-link" href={target} onClick={()=>rememberProcessPosition(user?.id||'')}>{children}</a>;
}

export function GuidanceText({text,link}:{text:string;link?:{label:string;href:string}}){
 const index=link?text.indexOf(link.label):-1;
 return link&&index>=0?<>{text.slice(0,index)}<GuidanceLink href={link.href}>{link.label}</GuidanceLink>{text.slice(index+link.label.length)}</>:<>{text}</>;
}
