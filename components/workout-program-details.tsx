import type {WorkoutItemAdvanced,WorkoutSetPrescription} from '@/lib/workout-advanced';

function formatStep(step:WorkoutSetPrescription) {
  const load=step.load;
  const weight=load?('kg' in load?`${load.kg} kg`:`${load.percent>0?'+':''}${load.percent}% dal passaggio precedente`):undefined;
  return [step.reps&&`${step.reps} rip.`,weight,step.rest===undefined?undefined:`recupero ${step.rest} s`]
    .filter(Boolean).join(' · ');
}

export function WorkoutProgramDetails({value}:{value:WorkoutItemAdvanced|null|undefined}) {
  if(!value)return null;
  const {block,series}=value;
  const title=block?`${block.kind==='superset'?'Superset':'Circuito'} · ${block.rounds} ${block.rounds===1?'giro':'giri'}`:'Serie differenziate';
  return <details className="advanced-program">
    <summary>{title}</summary>
    {block?.restAfterRound!==undefined&&<p>Recupero a fine giro {block.restAfterRound} s</p>}
    {series?.length?<ul>{series.map(set=><li key={set.series}>
      <strong>{block?'Giro':'Serie'} {set.series}</strong>{formatStep(set)&&` · ${formatStep(set)}`}
      {set.drops?.length?<ol>{set.drops.map((drop,index)=><li key={index}>
        Drop {index+1}{formatStep(drop)&&` · ${formatStep(drop)}`}
      </li>)}</ol>:null}
    </li>)}</ul>:<p>Una serie per esercizio a ogni giro.</p>}
  </details>;
}
