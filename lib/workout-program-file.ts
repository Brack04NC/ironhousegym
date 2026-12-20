import {z} from './validation.mjs';
import {type Exercise,type Workout,type WorkoutItem,WARMUP_EXERCISE_ID} from './gym-types';
import {parseWorkoutAdvanced,redactWorkoutAdvanced,validateWorkoutProgram,workoutItemAdvancedSchema} from './workout-advanced';
import type {WorkoutCsv} from './workout-csv';

const format='iron-house-gym-workout';
const programFileSchema=z.strictObject({
  format:z.literal(format),
  version:z.literal(1),
  title:z.string().trim().min(2).max(100),
  description:z.string().trim().max(3000),
  items:z.array(z.strictObject({
    type:z.enum(['free','machine']),
    name:z.string().trim().min(1).max(100),
    sets:z.number().int().min(1).max(100),
    reps:z.string().trim().min(1).max(40),
    weight:z.number().min(0).max(2000).nullable(),
    notes:z.string().trim().max(3000),
    description:z.string().trim().max(3000),
    advanced:workoutItemAdvancedSchema.nullable().optional(),
  })).min(1).max(60),
});

export function parseWorkoutProgramFile(source:string):{ok:true;workout:WorkoutCsv}|{ok:false;errors:string[]} {
  let value:unknown;
  try {value=JSON.parse(source);} catch {return {ok:false,errors:['Il file JSON non è valido.']};}
  const parsed=programFileSchema.safeParse(value);
  if(!parsed.success)return {ok:false,errors:['Usa un file JSON esportato da Iron House Gym con il formato versione 1.']};
  const {title,description,items}=parsed.data;
  const programProblem=validateWorkoutProgram(items.map(item=>({...item,
    exerciseId:item.name.toLocaleLowerCase('it')==='riscaldamento'?WARMUP_EXERCISE_ID:'',
  })),WARMUP_EXERCISE_ID);
  if(programProblem)return {ok:false,errors:[programProblem]};
  return {ok:true,workout:{title,description,items:items.map((item,index)=>({line:index+1,...item}))}};
}

export function makeWorkoutProgramFile(workout:Pick<Workout,'title'|'description'>,items:readonly WorkoutItem[],
  exercises:ReadonlyMap<string,Exercise>,includeLoads=false) {
  return JSON.stringify({
    format,version:1,title:workout.title,description:workout.description,
    items:items.map(item=>{
      const exercise=exercises.get(item.exercise_id);
      const machine=!!(item.machine_id||item.machine_name||exercise?.equipment==='machine');
      const advanced=parseWorkoutAdvanced(item.advanced_json);
      return {
        type:machine?'machine':'free',
        name:(machine&&item.machine_name)||exercise?.name||'Esercizio',
        sets:item.sets,reps:item.reps,weight:includeLoads?item.target_weight:null,
        notes:item.notes,description:item.description,
        ...(advanced?{advanced:includeLoads?advanced:redactWorkoutAdvanced(advanced)}:{}),
      };
    }),
  });
}
