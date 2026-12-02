'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import type {GymData,HistoryCursor,HistoryPage} from '@/lib/gym-types';

type Loaded = HistoryPage & {scope:string; snapshot:GymData};

export function useGymHistory(snapshot:GymData|null, memberId:string, exercise:string, workout:string, kind:string) {
  const [page,setPage]=useState<Loaded>();
  const [failure,setFailure]=useState<{scope:string;snapshot:GymData;after?:HistoryCursor}>();
  const pending=useRef<AbortController>(undefined);
  const params=new URLSearchParams({history:'1',member:memberId,kind});
  if(exercise)params.set('exercise',exercise);
  if(workout)params.set('workout',workout);
  const scope=exercise||workout ? params.toString() : '';

  const query=useCallback(async(after?:HistoryCursor)=>{
    if(!scope||!snapshot?.historySummary||pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    const search=new URLSearchParams(scope);
    if(after){
      search.set('beforeDate',after.date);
      search.set('beforeCreated',after.created);
      search.set('beforeId',after.id);
    }
    try{
      const response=await fetch('/api/gym?'+search,{cache:'no-store',signal:controller.signal});
      if(!response.ok)throw new Error();
      const result=await response.json() as HistoryPage;
      if(controller.signal.aborted)return;
      setFailure(undefined);
      setPage(previous=>{
        if(!previous||!after||previous.snapshot!==snapshot||previous.scope!==scope)return {...result,scope,snapshot};
        const seen=new Set(previous.entries.map(entry=>entry.id));
        return {...previous,...result,entries:[...previous.entries,...result.entries.filter(entry=>!seen.has(entry.id))]};
      });
    }catch{
      if(!controller.signal.aborted)setFailure({scope,snapshot,after});
    }finally{
      if(pending.current===controller)pending.current=undefined;
    }
  },[scope,snapshot]);

  useEffect(()=>{
    let active=true;
    queueMicrotask(()=>{if(active)void query();});
    return ()=>{active=false;pending.current?.abort();pending.current=undefined;};
  },[query]);

  const current=page?.scope===scope&&page.snapshot===snapshot?page:undefined;
  const failed=failure?.scope===scope&&failure?.snapshot===snapshot;
  return {
    page: current,
    failed,
    loadMore: ()=>{if(current?.next)void query(current.next);},
    retry: ()=>{void query(failed?failure.after:undefined);},
  };
}
