import { z } from './validation.mjs';

const loadSchema = z.union([
  z.strictObject({kg:z.number().min(0).max(2000)}),
  z.strictObject({percent:z.number().min(-100).max(1000)}),
]);
const restSchema = z.number().int().min(0).max(3600);
const repsSchema = z.string().trim().min(1).max(40);
const dropSchema = z.strictObject({
  reps:repsSchema.optional(),
  load:loadSchema.optional(),
  rest:restSchema.optional(),
});
const seriesSchema = dropSchema.extend({
  series:z.number().int().min(1).max(100),
  drops:z.array(dropSchema).min(1).max(5).optional(),
});
const blockSchema = z.strictObject({
  id:z.uuid(),
  kind:z.enum(['superset','circuit']),
  rounds:z.number().int().min(1).max(100),
  restAfterRound:restSchema.optional(),
});

export const workoutItemAdvancedSchema = z.strictObject({
  version:z.literal(1),
  block:blockSchema.optional(),
  series:z.array(seriesSchema).min(1).max(100).optional(),
}).refine(value=>!!value.block||!!value.series);

export type WorkoutItemAdvanced = z.infer<typeof workoutItemAdvancedSchema>;
export type WorkoutBlock = z.infer<typeof blockSchema>;
export type WorkoutStepLoad = z.infer<typeof loadSchema>;
export type WorkoutSetPrescription = z.infer<typeof dropSchema>;
export type WorkoutSeriesPrescription = z.infer<typeof seriesSchema>;

export function parseWorkoutAdvanced(value:string|null|undefined):WorkoutItemAdvanced|null {
  if (!value) return null;
  try {return workoutItemAdvancedSchema.parse(JSON.parse(value));}
  catch {return null;}
}

export const incompleteWorkoutMessage='Scheda incompleta. Riconnettiti e aggiorna l’app per recuperare gli esercizi. Le modifiche in attesa restano sul dispositivo.';

export function completeWorkoutItems(workout:{item_count?:number},items:readonly {id:string;advanced_json?:string|null}[]) {
  return items.length>0 && (workout.item_count===undefined || workout.item_count===items.length) &&
    new Set(items.map(item=>item.id)).size===items.length &&
    items.every(item=>item.advanced_json==null || parseWorkoutAdvanced(item.advanced_json)!==null);
}

// Older apps could edit an incomplete copy of an advanced workout. Only
// allow removals when the editor confirms how many rows it started with.
export function unverifiedWorkoutBase(original:readonly {advanced_json?:string|null}[],retained:number,count?:number) {
  return count===undefined ? retained<original.length && original.some(item=>item.advanced_json!=null) : count!==original.length;
}

export function validateWorkoutProgram(
  items:readonly {sets:number;exerciseId:string;advanced?:WorkoutItemAdvanced|null}[],
  warmupId:string,
) {
  const blocks = new Map<string,{block:WorkoutBlock;last:number;count:number}>();
  let stepCount = 0;
  for (const [index,item] of items.entries()) {
    stepCount += item.sets;
    const advanced = item.advanced;
    if (!advanced) continue;
    if (item.exerciseId===warmupId) return 'Il riscaldamento resta un esercizio singolo da registrare in minuti.';
    const series = advanced.series??[];
    if (new Set(series.map(set=>set.series)).size!==series.length||series.some(set=>set.series>item.sets)) {
      return 'Controlla che ogni prescrizione faccia riferimento a una serie diversa della scheda.';
    }
    if (series.some(set=>set.series===1&&set.load&&'percent' in set.load)) {
      return 'Indica un carico in kg o usa il tuo riferimento nella prima serie.';
    }
    stepCount += series.reduce((count,set)=>count+(set.drops?.length??0),0);
    const {block} = advanced;
    if (!block) continue;
    if (item.sets!==block.rounds) return 'Tutti gli esercizi del blocco devono avere una serie per giro.';
    const existing = blocks.get(block.id);
    if (existing && (existing.last!==index-1||existing.block.kind!==block.kind||
      existing.block.rounds!==block.rounds||existing.block.restAfterRound!==block.restAfterRound)) {
      return 'Gli esercizi dello stesso blocco devono essere consecutivi e usare gli stessi giri e recuperi.';
    }
    blocks.set(block.id,{block,last:index,count:(existing?.count??0)+1});
  }
  for (const {block,count} of blocks.values()) {
    if (block.kind==='superset'&&count!==2) return 'Un superset deve contenere due esercizi.';
    if (block.kind==='circuit'&&count<3) return 'Un circuito deve contenere almeno tre esercizi.';
  }
  if (stepCount>6000) return 'Il programma supera il limite di 6000 serie e passaggi.';
}

export function workoutAdvancedSteps(advanced:WorkoutItemAdvanced|null|undefined,series:number) {
  return 1+(advanced?.series?.find(set=>set.series===series)?.drops?.length??0);
}

type PlanItem = {id:string;sets:number;reps:string;weight:number|null;advanced?:WorkoutItemAdvanced|null};
export type WorkoutPlanStep<T extends PlanItem> = {
  id:string;
  item:T;
  series:number;
  step:number;
  round:number|null;
  block:WorkoutBlock|null;
  reps:string;
  load:WorkoutStepLoad|null;
  rest:number|undefined;
  transition:'drop'|'series'|'exercise'|'round'|'finish';
};

/** Compilation order is block, round, exercise, then load-reduction steps. */
export function expandWorkoutPlan<T extends PlanItem>(items:readonly T[]):WorkoutPlanStep<T>[] {
  const sequence:WorkoutPlanStep<T>[] = [];
  function append(item:T,series:number,block:WorkoutBlock|null,lastInRound:boolean) {
    const prescription = item.advanced?.series?.find(candidate=>candidate.series===series);
    const drops = prescription?.drops??[];
    const baseLoad = item.weight===null?null:{kg:item.weight};
    for (const [step,current] of [prescription,...drops].entries()) {
      const drop = step<drops.length;
      sequence.push({
        id:`${item.id}:${series}:${step}`,item,series,step,round:block?series:null,block,
        reps:current?.reps??prescription?.reps??item.reps,
        load:current?.load??(step===0?baseLoad:null),
        rest:current?.rest??(drop||(block&&!lastInRound)?0:block?.restAfterRound),
        transition:drop?'drop':block?(lastInRound?'round':'exercise'):'series',
      });
    }
  }
  for (let index=0;index<items.length;) {
    const item = items[index];
    const block = item.advanced?.block;
    if (!block) {
      for (let series=1;series<=item.sets;series++) append(item,series,null,false);
      index++;
      continue;
    }
    const group = [item];
    index++;
    while (items[index]?.advanced?.block?.id===block.id) group.push(items[index++]);
    for (let round=1;round<=block.rounds;round++) {
      group.forEach((member,position)=>append(member,round,block,position===group.length-1));
    }
  }
  sequence.forEach((current,index)=>{
    const next = sequence[index+1];
    if (!next) current.transition='finish';
    else if (!current.block&&current.transition==='series'&&next.item.id!==current.item.id) current.transition='exercise';
  });
  return sequence;
}

export function prescribedLoad(load:WorkoutStepLoad|null,reference:number|null,previousActual:number|null) {
  if (!load) return reference;
  if ('kg' in load) return load.kg;
  if (previousActual===null) return null;
  return Math.round(Math.min(2000,previousActual*(1+load.percent/100))*100)/100;
}

export function redactWorkoutAdvanced(value:WorkoutItemAdvanced|null|undefined) {
  if (!value?.series) return value;
  const withoutLoad=({reps,rest}:WorkoutSetPrescription)=>({
    ...(reps!==undefined?{reps}:{}),
    ...(rest!==undefined?{rest}:{}),
  });
  return {...value,series:value.series.map(({series,drops,...prescription})=>({
    series,
    ...withoutLoad(prescription),
    ...(drops?{drops:drops.map(withoutLoad)}:{}),
  }))};
}

export function withWorkoutAdvanced(block?:WorkoutBlock,series?:WorkoutSeriesPrescription[]):WorkoutItemAdvanced|null {
  return block||series?.length ? {version:1, ...(block?{block}:{}), ...(series?.length?{series}:{})} : null;
}
