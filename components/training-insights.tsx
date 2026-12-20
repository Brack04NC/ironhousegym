'use client';

import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {CartesianGrid, Line, LineChart, XAxis, YAxis} from 'recharts';
import {ChartContainer, ChartTooltip, ChartTooltipContent} from '@/components/ui/chart';
import {formatMemberExpiryDate,romeDate} from '@/lib/member-expiry';
import {exerciseGoal, goalKinds, goalLabels,type GoalInput,type GoalKind,type PersonalGoal,type PersonalGoalChange,type Progression,type ProgressionPoint} from '@/lib/training-insights';
import {compareEntriesNewest} from '@/lib/gym-progress';
import type {Entry, Exercise} from '@/lib/gym-types';
import style from './training-insights.module.css';

const number=(value:number)=>value.toLocaleString('it-IT',{maximumFractionDigits:2});
function formatPeriod(from:string,through:string) {
  return from==='0001-01-01' ? `Fino al ${formatMemberExpiryDate(through)}`
    : from===through ? formatMemberExpiryDate(from)
      : `${formatMemberExpiryDate(from)} – ${formatMemberExpiryDate(through)}`;
}

async function requestInsights<T>(url:string,options?:RequestInit):Promise<T> {
  const response=await fetch(url,{cache:'no-store',...options});
  const data:unknown=await response.json().catch(()=>null);
  if (!response.ok) {
    const message=data && typeof data==='object' && 'error' in data ? data.error : undefined;
    throw new Error(typeof message==='string' ? message : 'Il servizio è temporaneamente indisponibile.');
  }
  return data as T;
}

function useInsights<T>(url:string,offline:boolean,source?:object) {
  const [snapshot,setSnapshot]=useState<{url:string;data:T}>();
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    if (offline) return;
    const request=new AbortController();
    void requestInsights<T>(url,{signal:request.signal}).then(data=>{
      if (!request.signal.aborted) {setSnapshot({url,data});setError('');}
    }).catch(error=>{
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : 'Impossibile caricare i dati.');
    });
    return ()=>request.abort();
  },[url,refresh,offline,source]);
  return {data:snapshot?.url===url?snapshot.data:undefined,error,retry:()=>{setError('');setRefresh(value=>value+1);}};
}

function useInsightWrite(owner:string,onSaved:()=>void,queueGoal?:(change:PersonalGoalChange,operationId:string)=>Promise<void>) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const last=useRef<{payload:string; operationId:string}>(undefined);
  const sending=useRef(false);
  async function save(change:object,message:string,goalChange?:PersonalGoalChange) {
    if (sending.current) return false;
    sending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    const payload=JSON.stringify(change);
    const operationId=last.current?.payload===payload ? last.current.operationId : crypto.randomUUID();
    last.current={payload,operationId};
    try {
      if (queueGoal && goalChange) {
        await queueGoal(goalChange,operationId);
        setNotice('Modifica salvata sul dispositivo.');
      } else {
        await requestInsights('/api/training-insights',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...change,operationId,expectedMemberId:owner}),
        });
        setNotice(message);
        onSaved();
      }
      last.current=undefined;
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Salvataggio non riuscito.');
      return false;
    } finally {sending.current=false;setBusy(false);}
  }
  return {busy,error,notice,save};
}

type GoalForm = {
  id:string; revision:number|null; kind:GoalKind; exerciseId:string; target:string; deadline:string; createdOn?:string;
};
const newGoal=():GoalForm=>({id:crypto.randomUUID(),revision:null,kind:'weekly_sessions',exerciseId:'',target:'',deadline:'',createdOn:romeDate()});

export function PersonalGoals({owner,exercises,offline,cached,refresh,queueGoal}:{
  owner:string; exercises:Exercise[]; offline:boolean; cached?:PersonalGoal[]; refresh:()=>void;
  queueGoal?:(change:PersonalGoalChange,operationId:string)=>Promise<void>;
}) {
  const heading=useId();
  const [form,setForm]=useState<GoalForm>();
  const [showArchived,setShowArchived]=useState(false);
  const state=useInsights<{goals:PersonalGoal[]}>('/api/training-insights?'+new URLSearchParams({owner}),offline,cached);
  const write=useInsightWrite(owner,()=>{state.retry();refresh();},queueGoal);
  const fromServer=new Map((state.data?.goals??[]).map(goal=>[goal.id,goal]));
  for (const goal of cached??[]) {
    const saved=fromServer.get(goal.id);
    if (goal.pending || !saved || goal.revision>saved.revision || offline) fromServer.set(goal.id,goal);
  }
  const goals=[...fromServer.values()];
  const visible=goals.filter(goal=>showArchived || !goal.archivedOn);
  const archived=goals.filter(goal=>goal.archivedOn).length;
  const canEdit=!offline || !!queueGoal;
  const choices=exercises.filter(exercise=>exercise.muscle!=='Cardio' && (!exercise.archived || exercise.id===form?.exerciseId));
  const update=(patch:Partial<GoalForm>)=>setForm(current=>current ? {...current,...patch} : current);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const goal:GoalInput={kind:form.kind,exerciseId:exerciseGoal(form.kind)?form.exerciseId:null,
      target:Number(form.target),deadline:form.deadline || null};
    const change:PersonalGoalChange={action:'goal',id:form.id,revision:form.revision,goal,createdOn:form.createdOn};
    if (await write.save(change,'Obiettivo salvato.',change)) setForm(undefined);
  }

  function archive(goal:PersonalGoal) {
    const change:PersonalGoalChange={action:'archive-goal',id:goal.id,revision:goal.revision,archived:!goal.archivedOn};
    void write.save(change,goal.archivedOn?'Obiettivo ripristinato.':'Obiettivo archiviato.',change);
  }

  return <section className={`panel ${style.panel}`} aria-labelledby={heading}>
    <div className={style.heading}>
      <h2 id={heading}>Obiettivi personali</h2>
      {canEdit && !form && <button type="button" className="btn btn-primary" onClick={()=>setForm(newGoal())}>Nuovo obiettivo</button>}
    </div>
    {offline && <p className={style.notice}>{queueGoal ? 'Risultati dell’ultima sincronizzazione. Le modifiche verranno inviate alla riconnessione.'
      : 'Ultimi obiettivi sincronizzati. Connettiti per modificarli e aggiornare i risultati.'}</p>}
    {!offline && !state.data && !cached && !state.error && <p role="status">Caricamento obiettivi…</p>}
    {!offline && state.error && <div className={style.actions}>
      <p role="alert" className={style.error}>{state.error}</p>
      <button type="button" className="btn btn-outline" onClick={state.retry}>Riprova</button>
    </div>}
    {write.error && <p role="alert" className={style.error}>{write.error}</p>}
    {write.notice && <p role="status">{write.notice}</p>}
    {form && canEdit && <form className={style.form} onSubmit={event=>void submit(event)}>
      <label>Tipo di obiettivo<select value={form.kind} disabled={form.revision!==null} onChange={event=>update({kind:event.target.value as GoalKind,exerciseId:'',target:''})}>
        {goalKinds.map(kind=><option key={kind} value={kind}>{goalLabels[kind].label}</option>)}
      </select></label>
      {exerciseGoal(form.kind) && <label>Esercizio<select required value={form.exerciseId} disabled={form.revision!==null} onChange={event=>update({exerciseId:event.target.value})}>
        <option value="">Scegli esercizio</option>
        {choices.map(exercise=><option key={exercise.id} value={exercise.id}>{exercise.name}</option>)}
      </select></label>}
      <label>Traguardo ({goalLabels[form.kind].unit})<input type="number" inputMode="decimal" step={goalLabels[form.kind].step}
        min={goalLabels[form.kind].step} max={goalLabels[form.kind].max} required value={form.target} onChange={event=>update({target:event.target.value})}/></label>
      <label>Scadenza (facoltativa)<input type="date" min={form.revision===null?romeDate():undefined} value={form.deadline} onChange={event=>update({deadline:event.target.value})}/></label>
      <div className={style.actions}>
        <button type="submit" className="btn btn-primary" disabled={write.busy}>Salva obiettivo</button>
        <button type="button" className="btn btn-outline" disabled={write.busy} onClick={()=>setForm(undefined)}>Annulla</button>
      </div>
    </form>}
    {!visible.length && (state.data||cached||offline) && <p className={style.notice}>Nessun obiettivo attivo.</p>}
    {visible.length>0 && <div className={style.cards}>{visible.map(goal=>{
      const {label,unit}=goalLabels[goal.kind];
      const title=goal.exerciseName ? `${label} · ${goal.exerciseName}` : label;
      const progress=Math.min(100,Math.floor(goal.current.value/goal.target*100));
      const status=goal.archivedOn ? 'Archiviato' : progress===100 ? 'Raggiunto'
        : goal.deadline && goal.deadline<romeDate() ? 'Scaduto' : 'In corso';
      return <article key={goal.id} className={style.card}>
        <h3>{title}</h3>
        {goal.pending ? <p role="status">Traguardo {number(goal.target)} {unit} · In attesa di sincronizzazione</p> : <>
          <p>{number(goal.current.value)} / {number(goal.target)} {unit} · {status}</p>
          <progress value={progress} max={100} aria-label={`Completamento — ${title}`}/>
          <p className={style.notice}>{progress}% · {formatPeriod(goal.current.from,goal.current.through)}</p>
          <p className={style.notice}>Valore iniziale {number(goal.baseline)} {unit}{goal.deadline && ` · Scadenza ${formatMemberExpiryDate(goal.deadline)}`}</p>
        </>}
        {!goal.pending && goal.history.length>0 && <details>
          <summary>Storico obiettivo</summary>
          <ul className={style.measurements}>{goal.history.map(period=><li key={period.from}>
            <span>{formatPeriod(period.from,period.through)}</span>
            <strong>{number(period.value)} {unit}</strong>
          </li>)}</ul>
        </details>}
        {canEdit && !goal.pending && <div className={style.actions}>
          {!goal.archivedOn && <button type="button" className="btn btn-outline" disabled={write.busy}
            onClick={()=>setForm({id:goal.id,revision:goal.revision,kind:goal.kind,exerciseId:goal.exerciseId??'',
              target:String(goal.target),deadline:goal.deadline??''})}>Modifica obiettivo</button>}
          <button type="button" className="btn btn-outline" disabled={write.busy} onClick={()=>archive(goal)}>{goal.archivedOn?'Ripristina':'Archivia'}</button>
        </div>}
      </article>;
    })}</div>}
    {archived>0 && <div className={style.actions}>
      <button type="button" className="btn btn-outline" aria-pressed={showArchived}
        onClick={()=>setShowArchived(value=>!value)}>{showArchived?'Nascondi archiviati':`Mostra archiviati (${archived})`}</button>
    </div>}
  </section>;
}

const metrics={
  weight:{label:'Carico migliore',unit:'kg'},
  reps:{label:'Ripetizioni al carico migliore',unit:'rip.'},
  volume:{label:'Volume',unit:'kg'},
  rpe:{label:'RPE medio',unit:''},
  rir:{label:'RIR medio',unit:'rip.'},
} as const;
type Metric=keyof typeof metrics;

function offlinePoints(entries:Entry[]):ProgressionPoint[] {
  return entries.filter(entry=>(entry.kind??'weight')==='weight').slice().sort(compareEntriesNewest).slice(0,20).map(entry=>({
    id:entry.id,date:entry.performed_at,label:'Registrazione nella copia locale',weight:entry.weight,reps:entry.reps,
    volume:entry.weight*entry.reps*entry.sets,rpe:entry.rpe??null,rir:entry.rir??null,session:false,
  }));
}

export function LoadProgression({owner,exerciseId,offline,localEntries,referenceKg,refresh,historySource}:{
  owner:string; exerciseId:string; offline:boolean; localEntries:Entry[]; referenceKg?:number; refresh:()=>void; historySource?:object;
}) {
  const heading=useId();
  const state=useInsights<Progression>('/api/training-insights?'+new URLSearchParams({owner,exercise:exerciseId}),offline,historySource);
  const write=useInsightWrite(owner,()=>{state.retry();refresh();});
  const [metric,setMetric]=useState<Metric>('weight');
  const [preferenceDraft,setPreferenceDraft]=useState<string>();
  const [ignored,setIgnored]=useState(false);
  const report=offline?undefined:state.data;
  const points=report?.points??offlinePoints(localEntries);
  const reference=report ? report.preference.referenceKg : referenceKg;
  const plotted=points.slice().reverse();
  const labels=new Map(plotted.map(point=>[point.id,new Date(point.date+'T12:00:00Z').toLocaleDateString('it-IT',{day:'2-digit',month:'2-digit',timeZone:'UTC'})]));
  const currentMetric=metrics[metric];

  function savePreference(incrementKg:number,referenceKg:number|null) {
    if (!report) return Promise.resolve(false);
    return write.save({action:'progression',exerciseId,revision:report.preference.revision,incrementKg,referenceKg},
      'Preferenze di progressione aggiornate.');
  }
  async function changeIncrement(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await savePreference(Number(preferenceDraft),report?.preference.referenceKg??null)) setPreferenceDraft(undefined);
  }

  return <section className={`panel ${style.panel}`} aria-labelledby={heading}>
    <div className={style.heading}>
      <h2 id={heading}>Analisi della progressione</h2>
      <label className={style.toolbar}>Misura del grafico<select value={metric} onChange={event=>setMetric(event.target.value as Metric)}>
        {Object.entries(metrics).map(([key,{label}])=><option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    {offline && <p className={style.notice}>Andamento basato sulle registrazioni disponibili nella copia locale.</p>}
    {!offline && state.error && <div className={style.actions}><p className={style.error} role="alert">{state.error}</p>
      <button type="button" className="btn btn-outline" onClick={state.retry}>Riprova</button></div>}
    {!offline && !state.error && !report && <p role="status">Caricamento progressione…</p>}
    {plotted.some(point=>point[metric]!=null) ? <ChartContainer role="group" className={style.chart}
      config={{[metric]:{label:currentMetric.label,color:'var(--primary)'}}} aria-label={currentMetric.label+' nel tempo'}>
      <LineChart accessibilityLayer data={plotted} margin={{top:12,right:16,bottom:8,left:0}}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 5"/>
        <XAxis dataKey="id" tickFormatter={id=>labels.get(String(id))??''} minTickGap={30} tickLine={false}/>
        <YAxis tickFormatter={number} width={53} domain={[0,'auto']} tickLine={false}/>
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(_label,payload)=>{
          const point=payload[0]?.payload as ProgressionPoint|undefined;
          return point ? `${formatMemberExpiryDate(point.date)} · ${point.label}` : '';
        }}/>}/>
        <Line type="linear" dataKey={metric} connectNulls={false} stroke={`var(--color-${metric})`} strokeWidth={2.5} dot={{r:4}} isAnimationActive={false}/>
      </LineChart>
    </ChartContainer> : (offline||report) && <p className={style.notice}>Nessun dato per questa misura.</p>}
    {!!points.length && <details>
      <summary>Dati delle ultime registrazioni e sessioni</summary>
      <ul className={style.measurements}>{points.map(point=><li key={point.id}>
        <span>{formatMemberExpiryDate(point.date)} · {point.label}</span>
        <strong>{point[metric]==null?'Non registrato':`${number(point[metric])} ${currentMetric.unit}`}</strong>
      </li>)}</ul>
    </details>}
    {report?.recent && report.previous && <p>
      Ultima sessione {number(report.recent.weight)} kg × {report.recent.reps}
      {' · '}Precedente {number(report.previous.weight)} kg × {report.previous.reps}
    </p>}
    {reference!=null && <p>Riferimento personale · <strong>{number(reference)} kg</strong>
      {report?.preference.referenceKg!=null && <> <button className="btn btn-quiet" type="button" disabled={write.busy}
        onClick={()=>void savePreference(report.preference.incrementKg,null)}>Rimuovi riferimento</button></>}
    </p>}
    {report && report.suggestedKg!=null && report.suggestedKg!==reference && !ignored && <div className={style.callout}>
      <h3>Carico suggerito · {number(report.suggestedKg)} kg</h3>
      <p>Hai raggiunto le ripetizioni previste con margine nelle ultime due sessioni confrontabili.</p>
      <div className={style.actions}>
        <button type="button" className="btn btn-primary" disabled={write.busy}
          onClick={()=>void savePreference(report.preference.incrementKg,report.suggestedKg)}>Usa come riferimento</button>
        <button type="button" className="btn btn-outline" onClick={()=>setIgnored(true)}>Ignora</button>
      </div>
    </div>}
    {report && <form className={style.form} onSubmit={event=>void changeIncrement(event)}>
      <label>Incremento del carico suggerito (kg)<input type="number" inputMode="decimal" min={.25} max={20} step={.01}
        required value={preferenceDraft??report.preference.incrementKg} onChange={event=>setPreferenceDraft(event.target.value)}/></label>
      <div className={style.actions}><button type="submit" className="btn btn-outline" disabled={write.busy||preferenceDraft===undefined}>Salva incremento</button></div>
    </form>}
    {write.error && <p role="alert" className={style.error}>{write.error}</p>}
    {write.notice && <p role="status">{write.notice}</p>}
  </section>;
}
