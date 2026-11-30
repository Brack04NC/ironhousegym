'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {GymData} from '@/lib/gym-types';

type Route = {view:string;mode:string;memberId:string;detailId:string};
type Visit = {account:string;position:number;route:Route};
const home:Route = {view:'home',mode:'user',memberId:'',detailId:''};
const adminViews = ['members','machines','official'];
const sharedViews = ['home','workouts','catalog','exercises','workout','exercise'];

function hasUnsavedWork(){
 return !!document.querySelector('[data-unsaved-notes="true"], [data-unsaved-workout="true"]');
}
export function mayLeaveGymView(){
 return !hasUnsavedWork() || window.confirm('Hai appunti o modifiche alla scheda non salvati. Vuoi scartarli?');
}
function sameRoute(a:Route,b:Route){
 return a.mode===b.mode && a.view===b.view && a.memberId===b.memberId && a.detailId===b.detailId;
}
function readVisit(state:unknown,account:string):Visit|null {
 const visit=(state as {gymVisit?:Visit}|null)?.gymVisit;
 if(!visit || visit.account!==account || !Number.isSafeInteger(visit.position))return null;
 const route=visit.route;
 if(!route || !['user','admin'].includes(route.mode) || ![...sharedViews,...adminViews].includes(route.view) ||
   typeof route.memberId!=='string' || typeof route.detailId!=='string')return null;
 return visit;
}

export function useGymNavigation(data:GymData|null,load:(memberId?:string)=>Promise<GymData|undefined>){
 const [route,setRoute]=useState<Route>(home);
 const current=useRef<Visit|null>(null);
 const latest=useRef(data);
 const revision=useRef(0);
 const fetching=useRef(false);
 const account=data?.member?.id;
 useEffect(()=>{latest.current=data;},[data]);

 const visit=useCallback(async(next:Visit,operation:'push'|'restore'|'pop')=>{
  const old=current.current;
  let snapshot=latest.current;
  if(!snapshot?.member || next.account!==snapshot.member.id)return false;
  let target=next.route;
  if(snapshot.member.role!=='admin' && (target.mode==='admin' || target.memberId || adminViews.includes(target.view)))target=home;
  if(target.mode!=='admin' && (target.memberId || adminViews.includes(target.view)))target=home;
  const change=!old || !sameRoute(old.route,target);
  if(operation!=='restore' && change && !mayLeaveGymView()){
   if(operation==='pop' && old)window.history.go(old.position-next.position);
   return false;
  }

  const serial=++revision.current;
  if(fetching.current || snapshot.selectedMember?.id!==(target.memberId || next.account)){
   fetching.current=true;
   try{
    const loaded=await load(target.memberId || undefined);
    if(serial!==revision.current || !loaded || loaded.member?.id!==next.account)return false;
    snapshot=loaded;
   }catch{
    if(operation==='pop' && old && serial===revision.current)window.history.go(old.position-next.position);
    return false;
   }finally{
    if(serial===revision.current)fetching.current=false;
   }
  }
  if(operation!=='push' && target.view==='workout' && !snapshot.workouts.some(w=>w.id===target.detailId))target={...target,view:'workouts',detailId:''};
  if(operation!=='push' && target.view==='exercise' && !snapshot.exercises.some(e=>e.id===target.detailId))target={...target,view:'exercises',detailId:''};
  const destination={...next,route:target};
  const state={...window.history.state,gymVisit:destination};
  if(operation==='push' && old && !sameRoute(old.route,target))window.history.pushState(state,'');
  else {
   if(operation==='push' && old)destination.position=old.position;
   window.history.replaceState(state,'');
  }
  current.current=destination;
  latest.current=snapshot;
  setRoute(target);
  return true;
 },[load]);

 useEffect(()=>{
  if(!account)return;
  const saved=readVisit(window.history.state,account);
  const first:Visit={account,position:0,route:home};
  current.current=first;
  void visit(saved || first,'restore');
  const onPop=(event:PopStateEvent)=>{
   const destination=readVisit(event.state,account);
   if(destination)void visit(destination,'pop');
  };
  function beforeUnload(event:BeforeUnloadEvent){
   if(hasUnsavedWork()){event.preventDefault();event.returnValue='';}
  }
  window.addEventListener('popstate',onPop);
  window.addEventListener('beforeunload',beforeUnload);
  return ()=>{
   revision.current=0;
   current.current=null;
   fetching.current=false;
   window.removeEventListener('popstate',onPop);
   window.removeEventListener('beforeunload',beforeUnload);
  };
 },[account,visit]);

 const navigate=useCallback((patch:Partial<Route>)=>{
  const old=current.current;
  if(!old)return Promise.resolve(false);
  const target={...old.route,detailId:'',...patch};
  if(target.memberId===old.account)target.memberId='';
  return visit({account:old.account,position:old.position+1,route:target},'push');
 },[visit]);
 return {route,navigate};
}
