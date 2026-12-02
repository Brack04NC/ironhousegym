'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import type {AdminList,AdminListCursor,GymData,WorkoutRecipient} from '@/lib/gym-types';

export async function fetchAdminList<T>(params: URLSearchParams, signal: AbortSignal) {
  const response=await fetch('/api/gym?'+params,{cache:'no-store',signal});
  if(!response.ok)throw new Error('Impossibile caricare i dati della palestra.');
  return response.json() as Promise<T>;
}

type Request = {account:string;scope:string;after?:AdminListCursor};
type CachedLists<T> = {account:string;pages:Map<string,AdminList<T>>};

export function useGymAdminList<T extends {id:string}>(ownerId:string, revision:number, list: 'members'|'official', query: string, archived=false) {
  const [cache,setCache]=useState<CachedLists<T>>();
  const [append,setAppend]=useState<Request>();
  const [failure,setFailure]=useState<Request>();
  const pending=useRef<AbortController>(undefined);
  const scope=new URLSearchParams({adminList:list,query,archived:archived?'1':'0'}).toString();
  const account=ownerId?ownerId+':'+revision:'';
  const page=account&&cache?.account===account?cache.pages.get(scope):undefined;
  const hasPage=!!page;

  const read=useCallback(async(after?:AdminListCursor)=>{
    if(!account||pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    const params=new URLSearchParams(scope);
    if(after){
      params.set('beforeTime',after.time);
      params.set('beforeId',after.id);
    }
    try{
      const result=await fetchAdminList<AdminList<T>>(params,controller.signal);
      if(controller.signal.aborted)return;
      setFailure(undefined);
      setCache(previous=>{
        const pages=previous?.account===account?new Map(previous.pages):new Map<string,AdminList<T>>();
        const current=pages.get(scope);
        pages.delete(scope);
        if(after&&current){
          const seen=new Set(current.items.map(item=>item.id));
          pages.set(scope,{...current,items:[...current.items,...result.items.filter(item=>!seen.has(item.id))],next:result.next});
        }else pages.set(scope,result);
        if(pages.size>8)pages.delete(pages.keys().next().value!);
        return {account,pages};
      });
    }catch{
      if(!controller.signal.aborted)setFailure({account,scope,after});
    }finally{
      if(pending.current===controller)pending.current=undefined;
    }
  },[account,scope]);

  useEffect(()=>{
    let active=true;
    if(!hasPage)void Promise.resolve().then(()=>{if(active)void read();});
    return ()=>{active=false;pending.current?.abort();pending.current=undefined;};
  },[hasPage,read]);

  const failed=failure?.scope===scope&&failure.account===account;
  function readFromList(after?:AdminListCursor){
    if(!account||pending.current)return;
    const request={account,scope,after};
    setAppend(request);
    setFailure(undefined);
    void read(after).finally(()=>setAppend(current=>current===request?undefined:current));
  }
  return {
    page,
    failed,
    pending:!failed&&(!page||append?.scope===scope&&append.account===account),
    loadMore:()=>{if(page?.next)readFromList(page.next);},
    retry:()=>{if(failed)readFromList(failure?.after);},
  };
}

export function useWorkoutRecipients(snapshot:GymData|null) {
  const [result,setResult]=useState<{snapshot:GymData;recipients:WorkoutRecipient[]}|{snapshot:GymData;failed:true}>();
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!snapshot)return;
    const controller=new AbortController();
    const params=new URLSearchParams({adminList:'recipients'});
    void fetchAdminList<{recipients:WorkoutRecipient[]}>(params,controller.signal).then(({recipients})=>{
      if(!controller.signal.aborted)setResult({snapshot,recipients});
    }).catch(()=>{
      if(!controller.signal.aborted)setResult({snapshot,failed:true});
    });
    return ()=>controller.abort();
  },[snapshot,revision]);
  const current=result?.snapshot===snapshot?result:undefined;
  return {
    recipients:current&&'recipients' in current?current.recipients:[],
    failed:!!current&&'failed' in current,
    loading:!!snapshot&&!current,
    retry:()=>{setResult(undefined);setRevision(value=>value+1);},
  };
}
