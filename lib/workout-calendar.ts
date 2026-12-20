import {z} from './validation.mjs';
import {addCalendarDays,isMemberExpiryDate,romeDate} from './member-expiry';
import {weekdayFromCalendarDate} from './workout-schedule';
import type {Workout} from './gym-types';

export const calendarDate = z.string().refine(isMemberExpiryDate,'Indica una data valida.');
export const calendarReminderTime = z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/);
// null inherits the more general setting. An empty string explicitly mutes the reminder.
export const calendarReminderOverride = z.union([calendarReminderTime,z.literal(''),z.null()]);
const occurrenceIdentity = z.object({workoutId:z.string().min(1).max(200),sourceDate:calendarDate});
export const calendarExceptionSchema = occurrenceIdentity.extend({
  targetDate:calendarDate.nullable(), reminder:calendarReminderOverride,
  revision:z.number().int().positive(),
});
export const calendarChangeSchema = occurrenceIdentity.extend({
  action:z.literal('workout-occurrence'), targetDate:calendarDate.nullable(), reminder:calendarReminderOverride,
  expectedRevision:z.number().int().positive().nullable(),
});
export type CalendarException = z.infer<typeof calendarExceptionSchema>;
export type CalendarChange = z.infer<typeof calendarChangeSchema>;
export class ChangedCalendarOccurrence extends Error {
  constructor(readonly remote:CalendarException|null) {
    super('Questa data è stata modificata su un altro dispositivo.');
  }
}
export type CalendarPeriod = {workoutId:string;weekdayMask:number;since:string;revision:number};
export type CalendarSession = {
  id?:string; workoutId:string; title:string; occurrenceDate?:string|null; startedAt:string;
  status:string;
};
export type WorkoutCalendarState = {exceptions:CalendarException[];periods:CalendarPeriod[];earliestDate:string;sessions?:CalendarSession[]};
export type CalendarOccurrence = {
  workoutId:string; title:string; sourceDate:string; date:string; state:'planned'|'completed'|'partial'|'interrupted'|'in-progress'|'missed'|'skipped'|'moved';
  exception?:CalendarException; readOnly:boolean; unplanned?:boolean;
};
export type WorkoutReminderSettings = {time:string; workouts:Record<string,string>};
export const defaultWorkoutReminderTime = '18:00';
export const reminderMinute = (time:string) => Number(time.slice(0,2))*60+Number(time.slice(3));
export const occurrenceKey = (workoutId:string,sourceDate:string) => JSON.stringify([workoutId,sourceDate]);

export function projectedException(change:CalendarChange):CalendarException {
  const {workoutId,sourceDate,targetDate,reminder,expectedRevision}=change;
  return {workoutId,sourceDate,targetDate,reminder,revision:(expectedRevision??0)+1};
}

export function setCalendarException(calendar:WorkoutCalendarState,exception:CalendarException,force=false) {
  const current=calendar.exceptions.find(item=>item.workoutId===exception.workoutId&&item.sourceDate===exception.sourceDate);
  if(!force&&current&&current.revision>exception.revision)return;
  calendar.exceptions=[
    ...calendar.exceptions.filter(item=>item.workoutId!==exception.workoutId||item.sourceDate!==exception.sourceDate),
    exception,
  ];
}

export function startOfCalendarWeek(day:string) {
  return addCalendarDays(day,1-weekdayFromCalendarDate(day));
}

export function shiftedCalendarMonth(day:string, by:number) {
  const date=new Date(day.slice(0,7)+'-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+by);
  return date.toISOString().slice(0,10);
}

export function deriveWorkoutOccurrences(
  workouts:readonly Workout[],calendar:WorkoutCalendarState|undefined,
  from:string,through:string,today:string,sessions:readonly CalendarSession[]=[],
):CalendarOccurrence[] {
  const result:CalendarOccurrence[]=[];
  const sessionsBySlot=new Map<string,CalendarSession>();
  for(const session of sessions) {
    if(!session.occurrenceDate)continue;
    const key=occurrenceKey(session.workoutId,session.occurrenceDate);
    const previous=sessionsBySlot.get(key);
    if(!previous||sessionRank(session.status)>sessionRank(previous.status))sessionsBySlot.set(key,session);
  }
  const visible=(date:string)=>date>=from&&date<=through;
  for(const workout of workouts) {
    // Archived suggestions disappear. Their actual sessions are added below.
    if(workout.archived)continue;
    const exceptions=calendar?.exceptions.filter(e=>e.workoutId===workout.id)??[];
    const exceptionByDay=new Map(exceptions.map(e=>[e.sourceDate,e]));
    const periods=(calendar?.periods.filter(p=>p.workoutId===workout.id)??[])
      .sort((a,b)=>a.since.localeCompare(b.since)||a.revision-b.revision);
    const currentMask=workout.schedule?.days.reduce((mask,day)=>mask|(1<<(day-1)),0)??0;
    const days=new Set(exceptions.filter(ex=>ex.targetDate!==ex.sourceDate).map(ex=>ex.sourceDate));
    for(let day=from;day<=through;day=addCalendarDays(day,1)) {
      if(day<today&&(!calendar||day<calendar.earliestDate))continue;
      const historical=day<today?periods.findLast(period=>period.since<=day):undefined;
      const mask=day<today?historical?.weekdayMask??0:currentMask;
      if(mask&(1<<(weekdayFromCalendarDate(day)-1)))days.add(day);
    }
    for(const sourceDate of days) {
      const exception=exceptionByDay.get(sourceDate);
      const target=exception?exception.targetDate:sourceDate;
      const session=sessionsBySlot.get(occurrenceKey(workout.id,sourceDate));
      const base={workoutId:workout.id,title:workout.title,sourceDate,exception};
      if(target===null) {
        if(visible(sourceDate))result.push({...base,date:sourceDate,state:'skipped',readOnly:!!session});
        continue;
      }
      if(target!==sourceDate&&visible(sourceDate))result.push({...base,date:sourceDate,state:'moved',readOnly:!!session});
      if(!visible(target))continue;
      result.push({...base,date:target,state:session?sessionState(session.status):target<today?'missed':'planned',
        readOnly:!!session});
    }
  }
  // Old sessions for an archived or replanned workout still belong to its calendar.
  const accounted=new Set(result.filter(item=>item.state!=='moved'&&item.state!=='skipped').map(item=>occurrenceKey(item.workoutId,item.sourceDate)));
  const accountedSessions=new Set<string>();
  for(const session of sessions) {
    if(session.id&&accountedSessions.has(session.id))continue;
    if(session.id)accountedSessions.add(session.id);
    const date=romeDate(new Date(session.startedAt));
    const key=session.occurrenceDate&&occurrenceKey(session.workoutId,session.occurrenceDate);
    if(!visible(date)||(key&&accounted.has(key)))continue;
    if(key)accounted.add(key);
    result.push({workoutId:session.workoutId,title:session.title,
      sourceDate:session.occurrenceDate??date,date,state:sessionState(session.status),readOnly:true,unplanned:true});
  }
  return result.sort((a,b)=>a.date.localeCompare(b.date)||a.title.localeCompare(b.title,'it')||a.sourceDate.localeCompare(b.sourceDate));
}

function sessionState(status:string):'completed'|'partial'|'interrupted'|'in-progress' {
  if(status==='interrupted')return 'interrupted';
  return status==='completed'?'completed':status==='in-progress'||status==='in_progress'||status==='active'?'in-progress':'partial';
}

function sessionRank(status:string) {
  const state=sessionState(status);
  return state==='completed'?3:state==='partial'?2:state==='in-progress'?1:0;
}
