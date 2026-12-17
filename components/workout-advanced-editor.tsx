'use client';

import {useState} from 'react';
import {ArrowDown,ArrowUp,Copy,Layers,Plus,Trash2} from 'lucide-react';
import {WARMUP_EXERCISE_ID} from '@/lib/gym-types';
import {
  withWorkoutAdvanced,type WorkoutBlock,type WorkoutItemAdvanced,type WorkoutSeriesPrescription,
  type WorkoutSetPrescription,
} from '@/lib/workout-advanced';

type Line = {id?:string;sourceItemId?:string;exerciseId:string;sets:string;advanced?:WorkoutItemAdvanced|null};
type Group<T> = {start:number;items:T[];block?:WorkoutBlock};

function groups<T extends Line>(items:readonly T[]) {
  const result:Group<T>[] = [];
  items.forEach((item,index)=>{
    const block=item.advanced?.block;
    const last=result.at(-1);
    if(block&&last?.block?.id===block.id) last.items.push(item);
    else result.push({start:index,items:[item],block});
  });
  return result;
}

function withBlock<T extends Line>(item:T,block?:WorkoutBlock):T {
  return {...item,sets:block?String(block.rounds):item.sets,advanced:withWorkoutAdvanced(block,item.advanced?.series)};
}

export function normalizeWorkoutGroups<T extends Line>(items:T[]) {
  const rows=groups(items);
  const blockIds=rows.flatMap(row=>row.block?[row.block.id]:[]);
  return rows.flatMap(({items,block})=>{
    if (block&&(blockIds.indexOf(block.id)!==blockIds.lastIndexOf(block.id)||
      (block.kind==='superset'?items.length!==2:items.length<3))) return items.map(item=>withBlock(item));
    return items;
  });
}

export function canMoveWorkoutLine<T extends Line>(items:T[],index:number,direction:number) {
  const next=items[index+direction];
  return !!next&&items[index]?.advanced?.block?.id===next.advanced?.block?.id;
}

function count(value:string,fallback:number,min:number,max:number) {
  if (!value) return fallback;
  return Math.min(max,Math.max(min,Math.trunc(Number(value))));
}

export function WorkoutBlocksEditor<T extends Line>({items,names,onChange,disabled}:{
  items:T[];names:readonly string[];onChange:(items:T[])=>void;disabled:boolean;
}) {
  const [kind,setKind]=useState<WorkoutBlock['kind']>('superset');
  const [start,setStart]=useState(0);
  const [size,setSize]=useState(3);
  const [rounds,setRounds]=useState(3);
  const rows=groups(items);
  const blockSize=kind==='superset'?2:size;
  const selected=items.slice(start,start+blockSize);
  const canCreate=selected.length===blockSize&&selected.every(line=>line.exerciseId&&
    line.exerciseId!==WARMUP_EXERCISE_ID&&!line.advanced?.block);
  const updateBlock=(group:Group<T>,block?:WorkoutBlock)=>{
    onChange(items.map((item,index)=>index>=group.start&&index<group.start+group.items.length?withBlock(item,block):item));
  };
  function moveGroup(index:number,direction:number) {
    const next=[...rows];
    [next[index],next[index+direction]]=[next[index+direction],next[index]];
    onChange(next.flatMap(group=>group.items));
  }
  function duplicateGroup(group:Group<T>) {
    if(!group.block||items.length+group.items.length>60)return;
    const block={...group.block,id:crypto.randomUUID()};
    const copied=group.items.map(item=>withBlock({...item,id:undefined,sourceItemId:undefined},block));
    const insert=group.start+group.items.length;
    onChange([...items.slice(0,insert),...copied,...items.slice(insert)]);
  }
  return <details className="settings-card advanced-blocks-editor">
    <summary>Blocchi avanzati · Superset e circuiti</summary>
    <p className="settings-help">Raggruppa esercizi consecutivi. Un superset contiene due esercizi. Un circuito ne contiene almeno tre.</p>
    {rows.map((group,index)=>group.block&&<fieldset key={group.block.id} disabled={disabled}>
      <legend>{group.block.kind==='superset'?'Superset':'Circuito'} · Esercizi {group.start+1}–{group.start+group.items.length}</legend>
      <div className="editor-numbers">
        <label className="field"><span>Giri</span>
          <input type="number" min={1} max={100} value={group.block.rounds}
            onChange={event=>updateBlock(group,{...group.block!,rounds:count(event.target.value,group.block!.rounds,1,100)})}/>
        </label>
        <label className="field"><span>Recupero a fine giro (s)</span>
          <input type="number" min={0} max={3600} placeholder="Impostazioni atleta" value={group.block.restAfterRound??''}
            onChange={event=>updateBlock(group,{...group.block!,restAfterRound:event.target.value===''?undefined:count(event.target.value,0,0,3600)})}/>
        </label>
      </div>
      <div className="settings-actions">
        <button type="button" className="btn btn-quiet" disabled={index===0} onClick={()=>moveGroup(index,-1)} aria-label="Sposta blocco in alto"><ArrowUp size={16}/></button>
        <button type="button" className="btn btn-quiet" disabled={index===rows.length-1} onClick={()=>moveGroup(index,1)} aria-label="Sposta blocco in basso"><ArrowDown size={16}/></button>
        <button type="button" className="btn btn-outline" disabled={items.length+group.items.length>60} onClick={()=>duplicateGroup(group)}><Copy size={16}/>Duplica blocco</button>
        <button type="button" className="btn btn-quiet" onClick={()=>updateBlock(group)}>Separa esercizi</button>
        <button type="button" className="btn btn-quiet" onClick={()=>onChange(items.filter((_,position)=>position<group.start||position>=group.start+group.items.length))}>
          <Trash2 size={16}/>Rimuovi blocco
        </button>
      </div>
    </fieldset>)}
    {!!items.length&&<fieldset disabled={disabled}>
      <legend>Crea blocco</legend>
      <div className="form-grid two">
        <label className="field"><span>Tecnica</span><select value={kind} onChange={event=>setKind(event.target.value as WorkoutBlock['kind'])}>
          <option value="superset">Superset</option><option value="circuit">Circuito</option>
        </select></label>
        <label className="field"><span>Primo esercizio</span><select value={start} onChange={event=>setStart(Number(event.target.value))}>
          {names.map((name,index)=><option key={index} value={index}>{index+1}. {name}</option>)}
        </select></label>
        {kind==='circuit'&&<label className="field"><span>Numero di esercizi</span>
          <input type="number" min={3} max={60} value={size} onChange={event=>setSize(count(event.target.value,3,3,60))}/>
        </label>}
        <label className="field"><span>Giri</span>
          <input type="number" min={1} max={100} value={rounds} onChange={event=>setRounds(count(event.target.value,3,1,100))}/>
        </label>
      </div>
      <button type="button" className="btn btn-outline" disabled={!canCreate} onClick={()=>updateBlock(
        {start,items:selected},{id:crypto.randomUUID(),kind,rounds})}><Layers size={16}/>Crea blocco</button>
    </fieldset>}
  </details>;
}

function SetFields({value,onChange,label,relativeAllowed}:{value:WorkoutSetPrescription;onChange:(value:WorkoutSetPrescription)=>void;label:string;relativeAllowed:boolean}) {
  const [relative,setRelative]=useState(!!value.load&&'percent' in value.load);
  const usesPercent=relative&&relativeAllowed;
  const load=value.load?(usesPercent&&'percent' in value.load?value.load.percent:!usesPercent&&'kg' in value.load?value.load.kg:''):'';
  return <div className="form-grid two">
    <label className="field"><span>Ripetizioni · {label}</span>
      <input maxLength={40} placeholder="Come da esercizio" value={value.reps??''}
        onChange={event=>onChange({...value,reps:event.target.value||undefined})}/>
    </label>
    {relativeAllowed&&<label className="field"><span>Tipo carico · {label}</span>
      <select value={usesPercent?'percent':'kg'} onChange={event=>{
        setRelative(event.target.value==='percent');
        onChange({...value,load:undefined});
      }}><option value="kg">Kg</option><option value="percent">Variazione dal passaggio precedente (%)</option></select>
    </label>}
    <label className="field"><span>Carico ({usesPercent?'%':'kg'}) · {label}</span>
      <input type="number" step="any" min={usesPercent?-100:0} max={usesPercent?1000:2000} value={load}
        placeholder={usesPercent?'Es. -20':'Facoltativo'} onChange={event=>{
          const number=event.target.valueAsNumber;
          onChange({...value,load:Number.isFinite(number)?usesPercent?{percent:number}:{kg:number}:undefined});
        }}/>
    </label>
    <label className="field"><span>Recupero (s) · {label}</span>
      <input type="number" min={0} max={3600} value={value.rest??''} placeholder="Automatico"
        onChange={event=>onChange({...value,rest:event.target.value===''?undefined:event.target.valueAsNumber})}/>
    </label>
  </div>;
}

export function WorkoutSetsEditor({item,onChange,disabled}:{item:Line;onChange:(value:WorkoutItemAdvanced|null)=>void;disabled:boolean}) {
  const [number,setNumber]=useState(1);
  const series=item.advanced?.series??[];
  const max=Number(item.sets)||1;
  const current=Math.min(number,max);
  const change=(next:WorkoutSeriesPrescription[])=>onChange(withWorkoutAdvanced(item.advanced?.block,next));
  if(item.exerciseId===WARMUP_EXERCISE_ID)return null;
  return <details className="advanced-series-editor">
    <summary>Serie avanzate · Piramidali e drop set{series.length>0&&` (${series.length})`}</summary>
    <p className="settings-help">Modifica solo le serie con valori diversi. Per un piramidale cambia ripetizioni o carico tra le serie.</p>
    <fieldset disabled={disabled}>
      <div className="settings-actions">
        <label className="field"><span>{item.advanced?.block?'Giro':'Serie'} da personalizzare</span>
          <select value={current} onChange={event=>setNumber(Number(event.target.value))}>
            {Array.from({length:Math.min(100,max)},(_,index)=><option key={index} value={index+1}>{index+1}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-outline" disabled={series.some(set=>set.series===current)}
          onClick={()=>change([...series,{series:current}].sort((a,b)=>a.series-b.series))}>
          <Plus size={16}/>Personalizza serie
        </button>
      </div>
      {series.map((set,index)=>{
        const label=(item.advanced?.block?'Giro ':'Serie ')+set.series;
        const update=(value:WorkoutSeriesPrescription)=>change(series.map((row,i)=>i===index?value:row));
        return <fieldset key={set.series}>
          <legend>{label}</legend>
          <SetFields value={set} label={label} relativeAllowed={set.series>1} onChange={value=>update({...set,...value})}/>
          {set.drops?.map((drop,step)=><fieldset key={step}>
            <legend>Drop {step+1}</legend>
            <SetFields value={drop} label={label+' · Drop '+(step+1)} relativeAllowed
              onChange={value=>update({...set,drops:set.drops!.map((row,position)=>position===step?value:row)})}/>
            <button type="button" className="btn btn-quiet" onClick={()=>{
              const drops=set.drops!.filter((_,position)=>position!==step);
              update({...set,drops:drops.length?drops:undefined});
            }}><Trash2 size={16}/>Rimuovi passaggio</button>
          </fieldset>)}
          <div className="settings-actions">
            <button type="button" className="btn btn-outline" disabled={(set.drops?.length??0)>=5}
              onClick={()=>update({...set,drops:[...set.drops??[],{load:{percent:-20}}]})}>
              <Plus size={16}/>Aggiungi passaggio drop
            </button>
            <button type="button" className="btn btn-quiet" onClick={()=>change(series.filter((_,position)=>position!==index))}>
              <Trash2 size={16}/>Ripristina serie standard
            </button>
          </div>
        </fieldset>;
      })}
    </fieldset>
  </details>;
}
