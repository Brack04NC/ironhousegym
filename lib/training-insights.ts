import {z} from './validation.mjs';
import {addCalendarDays, isMemberExpiryDate, romeDate} from './member-expiry';
import type {Entry} from './gym-types';

export const goalKinds = ['weekly_sessions','monthly_sessions','weight','reps','monthly_volume','monthly_distance','monthly_hours'] as const;
export type GoalKind = typeof goalKinds[number];
export const goalLabels: Record<GoalKind, {label: string; unit: string; step: number; max: number}> = {
  weekly_sessions: {label:'Allenamenti settimanali', unit:'sessioni', step:1, max:100},
  monthly_sessions: {label:'Allenamenti mensili', unit:'sessioni', step:1, max:500},
  weight: {label:'Carico per esercizio', unit:'kg', step:.01, max:2000},
  reps: {label:'Ripetizioni per esercizio', unit:'rip.', step:1, max:1000},
  monthly_volume: {label:'Volume mensile', unit:'kg', step:.01, max:10_000_000},
  monthly_distance: {label:'Distanza cardio mensile', unit:'km', step:.01, max:30_000},
  monthly_hours: {label:'Durata mensile delle sessioni', unit:'ore', step:.01, max:744},
};

export const exerciseGoal = (kind: GoalKind) => kind === 'weight' || kind === 'reps';
export const personalGoalInput = z.object({
  kind:z.literal(goalKinds),
  exerciseId:z.string().min(1).max(200).nullable(),
  target:z.number().finite().positive(),
  deadline:z.string().refine(isMemberExpiryDate).nullable(),
}).superRefine(({kind,exerciseId,target}, ctx) => {
  const {step,max}=goalLabels[kind];
  if (target<step || target>max || (step===1 && !Number.isInteger(target))) {
    ctx.addIssue({code:'custom',path:['target'],message:'Controlla il valore del traguardo.'});
  }
  if (exerciseGoal(kind) !== !!exerciseId) {
    ctx.addIssue({code:'custom',path:['exerciseId'],message:'Seleziona un esercizio per questo obiettivo.'});
  }
});

export type GoalInput = z.infer<typeof personalGoalInput>;
export const personalGoalChangeSchema=z.object({
  action:z.literal('goal'),id:z.uuid(),revision:z.number().int().positive().nullable(),goal:personalGoalInput,
  createdOn:z.string().refine(isMemberExpiryDate).optional(),
});
export const personalGoalArchiveSchema=z.object({
  action:z.literal('archive-goal'),id:z.uuid(),revision:z.number().int().positive(),archived:z.boolean(),
});
export type PersonalGoalChange=z.infer<typeof personalGoalChangeSchema>|z.infer<typeof personalGoalArchiveSchema>;
export type GoalWindow = {from: string; through: string};
export type GoalPeriod = GoalWindow & {value: number};
const goalPeriodSchema=z.object({from:z.string().refine(isMemberExpiryDate),through:z.string().refine(isMemberExpiryDate),value:z.number().nonnegative()});
export const personalGoalReceiptSchema=personalGoalInput.safeExtend({
  id:z.uuid(),exerciseName:z.string().nullable(),baseline:z.number().nonnegative(),startedOn:z.string().refine(isMemberExpiryDate),
  archivedOn:z.string().refine(isMemberExpiryDate).nullable(),revision:z.number().int().positive(),current:goalPeriodSchema,
  history:z.array(goalPeriodSchema).max(6),
});
export type PersonalGoal = z.infer<typeof personalGoalReceiptSchema> & {pending?:boolean};

export function isPersonalGoalChange(value:{action:string}):value is PersonalGoalChange {
  return value.action==='goal' || value.action==='archive-goal';
}

export function matchesPersonalGoalReceipt(body:PersonalGoalChange,saved:PersonalGoal|undefined) {
  // A replay can read a revision edited later on another device. Only reuse
  // the latest row when it already supersedes this operation.
  if (!saved || saved.id!==body.id || saved.revision<(body.revision??0)+1) return false;
  if (saved.revision>(body.revision??0)+1) return true;
  if (body.action==='archive-goal') return !!saved.archivedOn===body.archived;
  return saved.kind===body.goal.kind && saved.exerciseId===body.goal.exerciseId &&
    saved.target===body.goal.target && saved.deadline===body.goal.deadline;
}

const romeOffset = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',timeZoneName:'longOffset'});
export function romeDayStart(date:string) {
  // The offset at midnight in Rome is the same as at UTC midnight for this
  // civil date. A DST change on that day takes place later, at 02:00 or 03:00.
  const atUtc = new Date(date+'T00:00:00Z');
  const offset = romeOffset.formatToParts(atUtc).find(part=>part.type==='timeZoneName')?.value.slice(3) || '+00:00';
  return new Date(date+'T00:00:00'+offset).toISOString();
}

function monthStart(day: string, delta = 0) {
  const at = new Date(day.slice(0,7) + '-01T00:00:00Z');
  at.setUTCMonth(at.getUTCMonth() + delta);
  return at.toISOString().slice(0,10);
}

function weekStart(day: string) {
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay() || 7;
  return addCalendarDays(day, 1-weekday);
}

export function goalCurrentWindow(kind:GoalKind, today:string):GoalWindow {
  const from = exerciseGoal(kind) ? '0001-01-01' : kind==='weekly_sessions' ? weekStart(today) : monthStart(today);
  return {from,through:today};
}

export function goalWindows(goal:Pick<PersonalGoal,'kind'|'startedOn'|'deadline'|'archivedOn'>, today=romeDate()) {
  const through = [today, goal.deadline ?? today, goal.archivedOn ?? today].sort()[0];
  const current = goalCurrentWindow(goal.kind,through);
  const first = goalCurrentWindow(goal.kind,goal.startedOn).from;
  const history:GoalWindow[] = [];
  for (let offset=0; offset<6; offset++) {
    const from = goal.kind==='weekly_sessions' ? addCalendarDays(weekStart(through),-7*offset) : monthStart(through,-offset);
    if (from<first || (!exerciseGoal(goal.kind) && from===current.from)) continue;
    const end = goal.kind==='weekly_sessions' ? addCalendarDays(from,6) : addCalendarDays(monthStart(from,1),-1);
    history.push({from,through:end<through?end:through});
  }
  return {current,history};
}

export type ProgressionPoint = {
  id:string; date:string; label:string; weight:number; reps:number; volume:number;
  rpe:number|null; rir:number|null; session:boolean;
};
export type ProgressionPreference = {incrementKg:number; referenceKg:number|null; revision:number|null};
export const defaultProgressionPreference:ProgressionPreference = {incrementKg:2.5,referenceKg:null,revision:null};
export type Progression = {
  points:ProgressionPoint[];
  previous:ProgressionPoint|null;
  recent:ProgressionPoint|null;
  preference:ProgressionPreference;
  suggestedKg:number|null;
};

type WeightEntry = Pick<Entry,'weight'|'reps'|'sets'|'workout_item_id'|'series_number'> & {rpe?:number|null; rir?:number|null; series_step?:number|null};
export function aggregateProgression(meta:Pick<ProgressionPoint,'id'|'date'|'label'|'session'>, entries:WeightEntry[]):ProgressionPoint {
  const best = entries.reduce((a,b)=>a.weight>b.weight || (a.weight===b.weight && a.reps>=b.reps) ? a : b);
  const average = (field:'rpe'|'rir') => {
    const values=entries.flatMap(entry=>entry[field]==null ? [] : [entry[field]]);
    return values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  };
  return {...meta,weight:best.weight,reps:best.reps,volume:entries.reduce((total,row)=>total+row.weight*row.reps*row.sets,0),
    rpe:average('rpe'),rir:average('rir')};
}

type SimplePlanItem={id:string; exerciseId:string; sets:number; reps:string; advanced?:unknown; registration?:string; unavailable?:boolean};
export type ComparableSession={workoutId:string; status:string; plan:SimplePlanItem[]; entries:WeightEntry[]};

function comparableSets(session:ComparableSession,exerciseId:string) {
  if (session.status!=='completed' || session.plan.filter(item=>item.exerciseId===exerciseId).length!==1) return null;
  const item=session.plan.find(step=>step.exerciseId===exerciseId)!;
  if (item.advanced || item.unavailable || item.registration==='duration' || item.registration==='none') return null;
  const reps=/^(\d+)(?:\s*[-–—]\s*(\d+))?$/u.exec(item.reps.trim());
  if (!reps || item.sets!==session.entries.length || item.sets<1) return null;
  const topReps=Number(reps[2]??reps[1]);
  const series=new Set(session.entries.map(entry=>entry.series_number));
  const weight=session.entries[0].weight;
  if (weight<=0 || series.size!==item.sets || session.entries.some(entry=>
    entry.workout_item_id!==item.id || (entry.series_step??0)!==0 || entry.sets!==1 || entry.weight!==weight ||
    !entry.series_number || entry.series_number>item.sets || entry.reps<topReps ||
    !(entry.rir!=null ? entry.rir>=2 : entry.rpe!=null && entry.rpe<=8))) return null;
  return {item,weight,topReps};
}

// Use exactly the latest two sessions. A failed, changed or different workout
// must never be skipped to find an older pair that supports increasing weight.
export function suggestedLoad(recent:ComparableSession[], exerciseId:string, incrementKg:number):number|null {
  if (recent.length<2 || recent[0].workoutId!==recent[1].workoutId) return null;
  const [a,b]=recent.slice(0,2).map(session=>comparableSets(session,exerciseId));
  if (!a || !b || a.item.id!==b.item.id || a.item.sets!==b.item.sets ||
    a.item.reps.trim()!==b.item.reps.trim() || a.weight!==b.weight) return null;
  const next=Number((a.weight+incrementKg).toFixed(2));
  return next>2000 ? null : next;
}
