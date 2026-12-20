'use client';

import {useCallback,useEffect,useRef,useState} from 'react';

type PageList<T>={items:T[];next:string|null};
type Field='announcements'|'templates';

async function readPages<T extends {id:string}>(
 url:string,field:Field,signal:AbortSignal,pageCount:number,previous?:PageList<T>,
){
 const items=new Map(previous?.items.map(item=>[item.id,item]));
 let next=previous?.next;
 let loaded=0;
 do{
  const response=await fetch(url+(next?'&before='+encodeURIComponent(next):''),{cache:'no-store',signal});
  if(!response.ok)throw new Error();
  const page=await response.json() as {announcements?:T[];templates?:T[];next?:string|null};
  const rows=page[field];
  if(!Array.isArray(rows))throw new Error();
  for(const item of rows)items.set(item.id,item);
  next=page.next??null;
  loaded++;
 }while(next&&!previous&&loaded<pageCount&&!signal.aborted);
 return {items:[...items.values()],next,loaded:previous?pageCount+1:loaded};
}

// Refresh the pages already opened in one update, so foreground refresh does not
// collapse a long list or append to a stale cursor after a publication.
export function usePagedList<T extends {id:string}>(
 url:string,field:Field,enabled:boolean,revision:string|number,
){
 const [list,setList]=useState<PageList<T>>();
 const [error,setError]=useState('');
 const [loadingMore,setLoadingMore]=useState(false);
 const controller=useRef<AbortController|null>(null);
 const pages=useRef(1);
 const load=useCallback((previous?:PageList<T>)=>{
  if(!enabled)return;
  controller.current?.abort();
  const request=new AbortController();
  controller.current=request;
  void readPages<T>(url,field,request.signal,pages.current,previous).then(({items,next,loaded})=>{
   if(request.signal.aborted)return;
   pages.current=loaded;
   setList({items,next});
   setError('');
  }).catch(()=>{
   if(!request.signal.aborted)setError(field==='templates'?'Impossibile caricare i modelli.':'Impossibile caricare le comunicazioni.');
  }).finally(()=>{
   if(!request.signal.aborted)setLoadingMore(false);
  });
 },[url,field,enabled]);
 const reload=useCallback(()=>load(),[load]);
 useEffect(()=>{
  reload();
  return ()=>controller.current?.abort();
 },[revision,reload]);
 function loadMore(){
  if(!list?.next||loadingMore||!enabled)return;
  setLoadingMore(true);
  load(list);
 }
 return {items:list?.items,next:list?.next,error,reload,loadMore,loadingMore};
}
