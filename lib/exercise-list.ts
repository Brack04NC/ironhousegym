import {matchesMuscle} from './gym-types';
import type {Exercise,Entry,WorkoutItem,Workout,ExerciseHistorySummary} from './gym-types';
export const EXERCISE_ORDERS=[
 {value:'name-asc',label:'Nome · A–Z'}, {value:'name-desc',label:'Nome · Z–A'},
 {value:'muscle',label:'Gruppo muscolare'}, {value:'record-desc',label:'Record · dal più alto'},
 {value:'record-asc',label:'Record · dal più basso'}, {value:'recent',label:'Allenamento più recente'},
 {value:'workouts',label:'Più schede attive'}, {value:'entries',label:'Più registrazioni'},
] as const;
export type ExerciseOrder=typeof EXERCISE_ORDERS[number]['value'];
export function exerciseList(exercises:Exercise[],entries:Entry[],items:WorkoutItem[],workouts:Workout[],query:string,muscle:string,order:ExerciseOrder,history?:ExerciseHistorySummary[]){
 const metrics=new Map<string,{record:number|null;recent:string|null;entryCount:number;workouts:Set<string>}>(
  history?.map(({id,record,recent,entryCount})=>[id,{record,recent,entryCount,workouts:new Set<string>()}]));
 const metric=(id:string)=>{let m=metrics.get(id);if(!m){m={record:null,recent:null,entryCount:0,workouts:new Set()};metrics.set(id,m);}return m;};
 entries.forEach(e=>{const m=metric(e.exercise_id);if(!e.kind||e.kind==='weight')m.record=m.record===null?e.weight:Math.max(m.record,e.weight);m.recent=m.recent===null||e.performed_at>m.recent?e.performed_at:m.recent;m.entryCount++;});
 const active=new Set(workouts.filter(w=>!w.archived).map(w=>w.id));
 items.forEach(i=>{if(active.has(i.workout_id))metric(i.exercise_id).workouts.add(i.workout_id);});
 const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('it').trim();
 const collator=new Intl.Collator('it',{sensitivity:'base',numeric:true});
 const name=(a:Exercise,b:Exercise)=>collator.compare(a.name,b.name)||a.id.localeCompare(b.id);
 const nullable=(a:number|null,b:number|null,descending:boolean)=>a===null?(b===null?0:1):b===null?-1:descending?b-a:a-b;
 const list=exercises.filter(e=>matchesMuscle(e.muscle,muscle)&&normalize(e.name).includes(normalize(query)));
 list.sort((a,b)=>{const x=metric(a.id),y=metric(b.id);let result=0;
  switch(order){case 'name-desc':return -name(a,b);case 'muscle':result=collator.compare(a.muscle,b.muscle);break;
   case 'record-desc':result=nullable(x.record,y.record,true);break;case 'record-asc':result=nullable(x.record,y.record,false);break;
   case 'recent':result=nullable(x.recent===null?null:Date.parse(x.recent),y.recent===null?null:Date.parse(y.recent),true);break;
   case 'workouts':result=y.workouts.size-x.workouts.size;break;case 'entries':result=y.entryCount-x.entryCount;break;
  }return result||name(a,b);
 });
 return list.map(exercise=>({exercise,...metric(exercise.id),workoutCount:metric(exercise.id).workouts.size}));
}
