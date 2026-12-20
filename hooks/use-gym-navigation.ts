'use client';
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {GymData} from '@/lib/gym-types';
import {hasStaffCapability,type StaffCapability} from '@/lib/staff-roles';
import {saveNotesBeforeNavigation,unsavedNoteCards} from '@/lib/personal-notes-autosave';

type Route = {view:string;mode:string;memberId:string;detailId:string};
type Visit = {account:string;position:number;route:Route;fromWorkout?:boolean;fromToday?:boolean;fromCalendar?:boolean};
type ViewPosition = {scrollY:number;focusId?:string};
const home:Route = {view:'home',mode:'user',memberId:'',detailId:''};
const adminViewCapabilities:Record<string,StaffCapability> = {
 members:'members',machines:'catalog',official:'workouts',notifications:'members',communications:'communications',catalog:'catalog',
};
const adminViews=['members','machines','official','notifications','communications'];
const sharedViews = ['home','workouts','calendar','statistics','catalog','exercises','records','workout','training','exercise','record','settings'];

function hasUnsavedWork(savedNotes?: ReadonlySet<Element>){
 return unsavedNoteCards().some(card=>!savedNotes?.has(card)) || !!document.querySelector('[data-unsaved-workout="true"]');
}
export function mayLeaveGymView(savedNotes?: ReadonlySet<Element>){
 return !hasUnsavedWork(savedNotes) || window.confirm('Hai appunti o modifiche alla scheda non salvati. Vuoi scartarli?');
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
 const navigation=useRef({serial:0});
 const fetching=useRef(false);
 const heading=useRef<HTMLHeadingElement>(null);
 const positions=useRef(new Map<number,ViewPosition>());
 const nextPosition=useRef<ViewPosition>(undefined);
 const account=data?.member?.id;
 useEffect(()=>{latest.current=data;},[data]);

 useLayoutEffect(()=>{
  const position=nextPosition.current;
  if(!position)return;
  nextPosition.current=undefined;
  window.scrollTo({top:position.scrollY,behavior:'instant'});
  const origin=position.focusId?document.getElementById(position.focusId):null;
  const focus=origin??(position.focusId?.startsWith('today-launch-')||position.scrollY===0?heading.current:null);
  focus?.focus({preventScroll:true});
 },[route]);

 const visit=useCallback(async(next:Visit,operation:'push'|'replace'|'restore'|'pop')=>{
  const old=current.current;
  let snapshot=latest.current;
  if(!snapshot?.member || next.account!==snapshot.member.id)return false;
  let target=next.route;
  if(snapshot.member.role!=='admin' && (target.mode==='admin' || target.memberId || adminViews.includes(target.view)))target=home;
  if(target.mode==='admin'){
   const capability=adminViewCapabilities[target.view];
   if((capability&&!hasStaffCapability(snapshot.member,capability))||(target.memberId&&!hasStaffCapability(snapshot.member,'workouts'))){
    target={...home,mode:'admin'};
   }
  }
  if(target.mode!=='admin' && (target.memberId || adminViews.includes(target.view)))target=home;
  const change=!old || !sameRoute(old.route,target);
  const intent=++navigation.current.serial;
  if(operation!=='restore' && change){
   const cards=unsavedNoteCards();
   const saved=cards.length ? await saveNotesBeforeNavigation(cards) : undefined;
   if(intent!==navigation.current.serial)return false;
   if(!mayLeaveGymView(saved)){
    if(operation==='pop' && old)window.history.go(old.position-next.position);
    return false;
   }
   snapshot=latest.current;
   if(snapshot?.member?.id!==next.account)return false;
  }
  const focusId=operation==='push'&&next.fromToday&&old?.route.view==='home'
   ? 'today-launch-'+target.detailId : document.activeElement?.id||undefined;
  const priorPosition={scrollY:window.scrollY,focusId};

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
  if(target.view==='training'){
   const own = snapshot.workouts.find(w=>w.id===target.detailId && w.member_id===next.account);
   const active = snapshot.trainingSessions?.some(row=>row.workoutId===target.detailId && row.status==='in_progress');
   const usable = own && target.mode==='user' && (active || (!own.archived && snapshot.items.some(i=>i.workout_id===target.detailId)));
   if(!usable)target={...home,view:'workouts'};
   else if(operation==='restore')target={...target,view:'workout'};
  }
  if(operation!=='push' && target.view==='workout' && !snapshot.workouts.some(w=>w.id===target.detailId))target={...target,view:'workouts',detailId:''};
  if(operation!=='push' && (target.view==='exercise'||target.view==='record') && !snapshot.exercises.some(e=>e.id===target.detailId)){
   target={...target,view:target.view==='record'?'records':'exercises',detailId:''};
  }
  if(operation!=='restore'&&old&&!sameRoute(old.route,target)){
   positions.current.set(old.position,priorPosition);
   nextPosition.current=operation==='pop'?positions.current.get(next.position)??{scrollY:0}:{scrollY:0};
  }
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
  const restoration=window.history.scrollRestoration;
  const navigationState=navigation.current;
  const savedPositions=positions.current;
  window.history.scrollRestoration='manual';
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
   navigationState.serial++;
   revision.current=0;
   current.current=null;
   fetching.current=false;
   savedPositions.clear();
   window.history.scrollRestoration=restoration;
   window.removeEventListener('popstate',onPop);
   window.removeEventListener('beforeunload',beforeUnload);
  };
 },[account,visit]);

 const navigate=useCallback((patch:Partial<Route>,replace=false,trainingOrigin?:'today'|'calendar')=>{
  const old=current.current;
  if(!old)return Promise.resolve(false);
  const target={...old.route,detailId:'',...patch};
  if(target.memberId===old.account)target.memberId='';
  const fromWorkout=target.view==='training' && (sameRoute(old.route,target)
   ? old.fromWorkout
   : old.route.view==='workout' && old.route.detailId===target.detailId);
  const fromToday=target.view==='training' && (sameRoute(old.route,target)
   ? old.fromToday : trainingOrigin==='today'&&old.route.view==='home');
  const fromCalendar=target.view==='training'&&(sameRoute(old.route,target)
   ?old.fromCalendar:trainingOrigin==='calendar'&&old.route.view==='calendar');
  return visit({account:old.account,position:old.position+(replace?0:1),route:target,fromWorkout,fromToday,fromCalendar},replace?'replace':'push');
 },[visit]);
 const closeTraining=useCallback(()=>{
  const entry=current.current;
  if(entry?.route.view!=='training')return;
  if(entry.fromWorkout||entry.fromToday||entry.fromCalendar)window.history.back();
  else void navigate({view:'workout',detailId:entry.route.detailId},true);
 },[navigate]);
 return {route,navigate,closeTraining,heading};
}
