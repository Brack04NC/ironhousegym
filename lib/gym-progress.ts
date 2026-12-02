import type {Entry} from './gym-types';
export const REGISTRATION_TYPES=[{value:'all',label:'Tutti i tipi'},{value:'weight',label:'Pesi e ripetizioni'},{value:'stretch',label:'Statiche · allungamento'},{value:'contraction',label:'Statiche · contrazione'},{value:'cardio',label:'Cardio'},{value:'timed_set',label:'Tempi delle serie'}];
export function historyEntries(entries:Entry[],kind:string){return entries.filter(e=>kind==='all'||(e.kind||'weight')===kind);}

export function parseGymTimestamp(timestamp:string){
 return Date.parse(timestamp.includes(' ')?timestamp.replace(' ','T')+'Z':timestamp);
}

export function compareEntriesNewest(a:Entry,b:Entry){
 return b.performed_at.localeCompare(a.performed_at)||parseGymTimestamp(b.created_at)-parseGymTimestamp(a.created_at)||b.id.localeCompare(a.id);
}

export function trainingDays(entries: readonly Pick<Entry,'performed_at'>[]) {
 const counts=new Map<string,number>();
 for(const {performed_at} of entries)counts.set(performed_at,(counts.get(performed_at)??0)+1);
 return [...counts].sort(([a],[b])=>b.localeCompare(a)).map(([date,registrations])=>({date,registrations}));
}

export function trainingMonths(days: ReturnType<typeof trainingDays>, today: string) {
 const [year,month]=today.split('-').map(Number);
 const counts=new Map<string,number>();
 for(const {date} of days){
  const key=date.slice(0,7);
  counts.set(key,(counts.get(key)??0)+1);
 }
 return Array.from({length:6},(_,index)=>{
  const date=new Date(Date.UTC(year,month-6+index,1)).toISOString().slice(0,10);
  return {date,days:counts.get(date.slice(0,7))??0};
 });
}

export function cardioSpeed(e:Pick<Entry,'kind'|'speed'|'duration'|'distance'>){
 if(e.kind!=='cardio')return null;
 if(e.speed!=null)return e.speed;
 return e.distance!=null&&e.duration!=null&&e.duration>0?e.distance*3600/e.duration:null;
}
export function exerciseIdentity(e:{name:string;muscle:string;description:string}){
 const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('it');
 return JSON.stringify([e.name,e.muscle,e.description].map(normalize));
}

export const CARDIO_METRICS=[
 {value:'speed',label:'Velocità',unit:'km/h'},
 {value:'distance',label:'Distanza',unit:'km'},
 {value:'duration',label:'Durata',unit:'min'},
] as const;
export type CardioMetric=typeof CARDIO_METRICS[number]['value'];
export function cardioChartPoints(entries:Entry[],metric:CardioMetric){
 return entries.filter(e=>e.kind==='cardio').slice().sort((a,b)=>a.performed_at.localeCompare(b.performed_at)||a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id)).map(e=>({
  id:e.id,date:e.performed_at,
  value:metric==='speed'?cardioSpeed(e):metric==='distance'?e.distance??null:e.duration==null?null:e.duration/60,
  source:metric==='speed'?(e.speed!=null?'Velocità registrata':'Velocità media calcolata'):'',
 }));
}
