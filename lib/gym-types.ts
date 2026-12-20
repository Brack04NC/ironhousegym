import type { WorkoutCalendarState } from './workout-calendar';
import type { WorkoutSchedule } from './workout-schedule';
import type { WorkoutSessionSummary } from './workout-session-history';
import type { StaffRole } from './staff-roles';
import type { PersonalGoal } from './training-insights';

export const INVITATION_STATUS_LABELS = {
 pending: 'In attesa di attivazione',
 accepted: 'Utilizzato',
 expired: 'Scaduto',
 revoked: 'Annullato',
} as const;
export type InvitationStatus = keyof typeof INVITATION_STATUS_LABELS;

export type Member={
 id:string;name:string;email:string;role:'admin'|'user';staff_role?:StaffRole|null;status:'active'|'suspended';created_at:string;
 subscription_type?:string|null;subscription_starts_on?:string|null;subscription_expires_on?:string|null;medical_certificate_expires_on?:string|null;
 membership_managed?:number;
 badge_code?:string|null;badge_active?:number;app_access_blocked?:number;
 has_profile_photo?:number;workout_count?:number;entry_count?:number;last_entry?:string|null;last_invitation_status?:InvitationStatus|null;
};
export type Exercise={equipment?:'free'|'machine';archived?:number;id:string;owner_id:string|null;name:string;muscle:string;description:string};
export type Workout={id:string;member_id:string;creator_id:string;title:string;description:string;official:number;archived:number;version:number;created_at:string;updated_at:string;member_name?:string;variant_of_workout_id?:string|null;variant_number?:number|null;expires_on?:string|null;schedule?:WorkoutSchedule;item_count?:number};
export type WorkoutItem={machine_id?:string|null;machine_name?:string;advanced_json?:string|null;id:string;workout_id:string;exercise_id:string;position:number;sets:number;reps:string;target_weight:number|null;notes:string;description:string};
export type Annotation={member_id:string;item_id:string;weight:number|null;note:string;updated_at:string;revision?:string|null;source_entry_id?:string|null;weight_updated_at?:string|null};
export type Entry={speed?:number|null;kind?:string;duration?:number|null;distance?:number|null;id:string;member_id:string;exercise_id:string;workout_id:string|null;weight:number;reps:number;sets:number;workout_item_id?:string|null;series_number?:number|null;session_id?:string|null;series_step?:number|null;rpe?:number|null;rir?:number|null;note:string;performed_at:string;created_at:string};
export type GymData={initialized:boolean;identity:{name:string;email:string};member?:Member;selectedMember?:Member;members:Member[];exercises:Exercise[];workouts:Workout[];items:WorkoutItem[];annotations:Annotation[];entries:Entry[];adminWorkouts:Workout[];machines:Machine[];machineSettings:MachineSettings[];historySummary?:HistorySummary;workoutCalendar?:WorkoutCalendarState;adminSummary?:AdminSummary;trainingSessions?:WorkoutSessionSummary[];personalGoals?:PersonalGoal[];progressionReferences?:Record<string,number>};
export type AdminSummary={activeMembers:number;activeOfficialWorkouts:number;entries:number};
export type AdminListCursor={time:string;id:string};
export type AdminList<T>={items:T[];next:AdminListCursor|null;total?:number};
export type WorkoutRecipient=Pick<Member,'id'|'name'|'email'|'status'>;
export type ExerciseHistorySummary={id:string;entryCount:number;recent:string;record:number|null;stretch:number|null;contraction:number|null;cardio:number|null;distance:number|null};
export type HistorySummary={
  days:{date:string;registrations:number}[];
  total:number;
  exercises:ExerciseHistorySummary[];
  recordedExerciseIds:string[];
  recordExerciseIds:string[];
};
export type HistoryCursor={date:string;created:string;id:string};
export type HistoryPage={
  entries:Entry[]; next:HistoryCursor|null; total?:number; record?:Entry|null;
  weightDays?:{performed_at:string;weight:number}[]; cardioEntries?:Entry[];
};
// Include broad categories for existing exercises and specific training groups.
export const MUSCLES=[
 'Petto','Pettorali superiori','Pettorali inferiori',
 'Dorso','Dorsali','Trapezi','Romboidi','Lombari','Erettori spinali',
 'Spalle','Deltoidi anteriori','Deltoidi laterali','Deltoidi posteriori','Cuffia dei rotatori',
 'Bicipiti','Brachiale','Brachioradiale','Tricipiti','Avambracci',
 'Gambe','Quadricipiti','Ischiocrurali','Glutei','Adduttori','Abduttori','Flessori dell’anca','Polpacci','Tibiali',
 'Core','Addominali','Obliqui','Trasverso dell’addome','Serrato anteriore',
 'Collo','Full body','Cardio','Corsi',
];

export const MUSCLE_GROUPS=[
 {name:'Petto',parts:['Pettorali superiori','Pettorali inferiori']},
 {name:'Dorso',parts:['Dorsali','Trapezi','Romboidi','Lombari','Erettori spinali']},
 {name:'Spalle',parts:['Deltoidi anteriori','Deltoidi laterali','Deltoidi posteriori','Cuffia dei rotatori']},
 {name:'Braccia',parts:['Bicipiti','Brachiale','Brachioradiale','Tricipiti','Avambracci']},
 {name:'Gambe',parts:['Quadricipiti','Ischiocrurali','Glutei','Adduttori','Abduttori','Flessori dell’anca','Polpacci','Tibiali']},
 {name:'Core',parts:['Addominali','Obliqui','Trasverso dell’addome','Serrato anteriore']},
 {name:'Collo',parts:[]}, {name:'Full body',parts:[]}, {name:'Cardio',parts:[]}, {name:'Corsi',parts:[]},
];
export function matchesMuscle(category:string,selected:string){
 if(selected==='all')return true;
 const group=MUSCLE_GROUPS.find(g=>g.name===selected);
 return category===selected||!!group?.parts.includes(category);
}

export type MachineField={id:string;label:string;type:'text'|'number'|'boolean';value:string};
export type MachineStatus = 'available' | 'maintenance' | 'out_of_service' | 'retired';
export type Machine={
 id:string;exercise_id:string|null;name:string;muscle:string;description:string;status:MachineStatus;settings:MachineField[];
 availability_revision?:number;alternative_exercise_id?:string|null;alternative_machine_id?:string|null;
 maintenance_started_on?:string|null;maintenance_expected_on?:string|null;
};
export type MachineSettings={member_id:string;machine_id:string;fields:MachineField[];version:number;updated_at:string};

export const WARMUP_EXERCISE_ID = 'cardio-warmup';
export const warmupExercise = {id:WARMUP_EXERCISE_ID,name:'Riscaldamento'};
export const CARDIO_EXERCISES=[{id:'cardio-run',name:'Corsa'},{id:'cardio-elliptical',name:'Ellittica'},{id:'cardio-stairs',name:'Scale mobili / Stair climber'},{id:'cardio-treadmill',name:'Tapis roulant'},{id:'cardio-bike',name:'Cyclette'},warmupExercise];

type Registration = {
 kind:string; exerciseId:string; seriesNumber?:number;
};

export function isWorkoutSeriesRegistration(entry:Registration) {
 return entry.seriesNumber !== undefined &&
  (entry.kind === 'weight' || (entry.kind === 'cardio' && entry.exerciseId === WARMUP_EXERCISE_ID));
}

export function isWarmupRegistration(entry:Registration & {
 weight:number; reps:number; sets:number; duration?:number|null; speed?:number|null; distance?:number|null;
}) {
 return entry.kind === 'cardio' && entry.duration != null && entry.duration > 0 &&
  entry.distance == null && entry.speed == null && entry.weight === 0 && entry.reps === 1 && entry.sets === 1 &&
  (entry.seriesNumber === undefined || entry.seriesNumber === 1);
}
