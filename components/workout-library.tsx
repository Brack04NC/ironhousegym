'use client';

import {useEffect, useRef, useState} from 'react';
import {CalendarDays, ChevronRight, ClipboardList, Plus} from 'lucide-react';
import type {Workout, WorkoutRecipient} from '@/lib/gym-types';
import {addCalendarDays, formatMemberExpiryDate} from '@/lib/member-expiry';
import {WORKOUT_EXPIRY_NOTICE_DAYS, workoutExpiryDue, type WorkoutTemplate, type WorkoutTemplateSummary} from '@/lib/workout-library';
import {WorkoutRecipientPicker} from '@/components/workout-recipient-picker';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';

async function request<T>(body?: Record<string, unknown>, template = '1', signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/gym?templates=' + encodeURIComponent(template), {
    cache: 'no-store', signal,
    ...(body && {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}),
  });
  const result = await response.json() as {error?:string} & T;
  if (!response.ok) throw new Error(result.error ?? 'Impossibile aggiornare la libreria.');
  return result;
}

export function WorkoutLibrary({owner, revision, disabled, onEdit, onAssigned}: {
  owner:string; revision:number; disabled:boolean;
  onEdit:(template?:WorkoutTemplate, duplicate?:boolean)=>void; onAssigned:()=>void;
}) {
  const [list, setList] = useState<WorkoutTemplateSummary[]>();
  const [expanded, setExpanded] = useState(false);
  const [assign, setAssign] = useState<WorkoutTemplateSummary>();
  const [recipients, setRecipients] = useState<WorkoutRecipient[]>([]);
  const [choice, setChoice] = useState<WorkoutRecipient>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const attempt = useRef<{key:string;id:string}>(undefined);
  useEffect(() => {
    if (!expanded || disabled) return;
    const controller = new AbortController();
    void request<{templates:WorkoutTemplateSummary[]}>(undefined, '1', controller.signal)
      .then(result => {if (!controller.signal.aborted) setList(result.templates);})
      .catch(() => {if (!controller.signal.aborted) setNotice('Impossibile caricare i modelli.');});
    return () => controller.abort();
  }, [expanded, disabled, revision, refresh]);

  async function edit(template:WorkoutTemplateSummary, duplicate=false) {
    setBusy(true);
    setNotice('');
    try {
      const result = await request<{template:WorkoutTemplate}>(undefined, template.id);
      onEdit(result.template, duplicate);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : 'Impossibile aprire il modello.');
    } finally {setBusy(false);}
  }
  async function assignModel() {
    if (!assign || !recipients.length) return;
    const memberIds = recipients.map(member => member.id).sort();
    const key = JSON.stringify([assign.id, assign.revision, memberIds]);
    if (attempt.current?.key !== key) attempt.current = {key, id:crypto.randomUUID()};
    setBusy(true);
    setNotice('');
    try {
      const result = await request<{count:number}>({action:'template-assign',id:assign.id,
        expectedRevision:assign.revision,memberIds,assignmentId:attempt.current.id});
      attempt.current = undefined;
      setNotice(result.count === 1 ? 'Scheda assegnata.' : `${result.count} schede assegnate.`);
      setAssign(undefined);
      onAssigned();
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : 'Impossibile assegnare le schede.');
    } finally {setBusy(false);}
  }
  return <section className="panel settings-card" aria-labelledby="workout-library-title">
    <h2 id="workout-library-title"><ClipboardList size={18} aria-hidden="true"/>Modelli di schede</h2>
    <div className="settings-actions">
      <button type="button" className="btn btn-outline" aria-expanded={expanded} disabled={disabled}
        onClick={() => setExpanded(!expanded)}>{expanded ? 'Chiudi libreria' : 'Apri libreria'}</button>
      {expanded && <button type="button" className="btn btn-primary" disabled={disabled || busy} onClick={() => onEdit()}>
        <Plus size={16}/> Nuovo modello
      </button>}
    </div>
    {expanded && (list?.length ? <ul className="divide-y divide-border">{list.map(model => <li key={model.id} className="py-3">
      <strong>{model.title} · {model.count} esercizi</strong>
      {model.description && <p>{model.description}</p>}
      <div className="settings-actions">
        <button type="button" className="btn btn-outline" disabled={busy || disabled} onClick={() => void edit(model)}>Modifica modello</button>
        <button type="button" className="btn btn-outline" disabled={busy || disabled} onClick={() => void edit(model,true)}>Duplica</button>
        <button type="button" className="btn btn-primary" disabled={busy || disabled} onClick={() => {setAssign(model);setChoice(undefined);setRecipients([]);setNotice('');}}>Assegna</button>
      </div>
    </li>)}</ul> : <p>{list ? 'Nessun modello salvato.' : 'Caricamento dei modelli…'}</p>)}
    {notice && !assign && <p role="status">{notice}</p>}
    {expanded && notice && !assign && <button type="button" className="btn btn-outline" onClick={() => setRefresh(value=>value+1)}>Aggiorna elenco</button>}
    <Dialog open={!!assign} onOpenChange={open => {if (!open && !busy) setAssign(undefined);}}>
      <DialogContent>
        <DialogHeader><DialogTitle>Assegna {assign?.title}</DialogTitle><DialogDescription>Ogni atleta riceve una copia indipendente. Puoi selezionare fino a dieci destinatari.</DialogDescription></DialogHeader>
        <WorkoutRecipientPicker ownerId={owner} revision={revision} selected={choice} memberId={choice?.id??''} disabled={busy} onChange={setChoice}/>
        <button type="button" className="btn btn-outline" disabled={busy || !choice || recipients.length >= 10 || recipients.some(member=>member.id===choice.id)}
          onClick={() => {if (choice) {setRecipients([...recipients,choice]);setChoice(undefined);}}}>Aggiungi destinatario</button>
        <ul>{recipients.map(member => <li key={member.id}>{member.name} <button type="button" className="btn btn-quiet" disabled={busy}
          aria-label={'Rimuovi '+member.name} onClick={() => setRecipients(recipients.filter(value=>value.id!==member.id))}>Rimuovi</button></li>)}</ul>
        <button type="button" className="btn btn-primary" disabled={busy || disabled || !recipients.length} onClick={() => void assignModel()}>
          Assegna a {recipients.length} {recipients.length===1?'iscritto':'iscritti'}
        </button>
        {notice && <p role="alert">{notice}</p>}
      </DialogContent>
    </Dialog>
  </section>;
}

export function WorkoutExpiryNotice({workouts, today, onOpen}: {
  workouts: Workout[];
  today: string;
  onOpen: (workout: Workout) => void;
}) {
  const until=addCalendarDays(today,WORKOUT_EXPIRY_NOTICE_DAYS);
  const due=workouts.flatMap(workout=>{
    if(!workout.official||workout.archived||!workout.expires_on)return [];
    const status=workoutExpiryDue(workout.expires_on,today,until);
    return status?[{workout,status,expiresOn:workout.expires_on}]:[];
  }).sort((a,b)=>a.expiresOn.localeCompare(b.expiresOn)||a.workout.title.localeCompare(b.workout.title,'it'));
  if(!due.length)return null;
  return <section className="panel" aria-labelledby="workout-expiry-notice">
    <div className="panel-title"><h2 id="workout-expiry-notice">Schede da rinnovare</h2><CalendarDays size={18} aria-hidden="true"/></div>
    <p className="settings-help">Puoi continuare ad allenarti con queste schede. Chiedi al trainer quando aggiornare il programma.</p>
    <ul>{due.map(({workout,status,expiresOn})=><li key={workout.id}>
      <button type="button" className="recent-row" onClick={()=>onOpen(workout)}>
        <div><strong>{workout.title}</strong><span>{status==='expired'?'Scaduta':status==='today'?'Scade oggi':'In scadenza'} · {formatMemberExpiryDate(expiresOn)}</span></div>
        <ChevronRight size={17} aria-hidden="true"/>
      </button>
    </li>)}</ul>
  </section>;
}

export function WorkoutExpiration({workout, today, editable, onSave}: {
  workout: Workout; today: string; editable: boolean; onSave: (expiresOn:string|null, expectedExpiry:string|null)=>Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!workout.official || workout.archived) return null;
  const due = workoutExpiryDue(workout.expires_on, today, addCalendarDays(today, WORKOUT_EXPIRY_NOTICE_DAYS));
  return <div className="workout-summary">
    {workout.expires_on && <span className={due==='expired'?'tag tag-red':'tag'}>
      {due==='expired'?'Scheda scaduta':due==='today'?'Scade oggi':due==='soon'?'In scadenza':'Valida fino al'} · {formatMemberExpiryDate(workout.expires_on)}
    </span>}
    {editable && <button type="button" className="btn btn-outline" onClick={() => {setNext(workout.expires_on??'');setError('');setOpen(true);}}>
      <CalendarDays size={16}/> {workout.expires_on ? 'Rinnova o modifica scadenza' : 'Imposta scadenza'}
    </button>}
    <Dialog open={open} onOpenChange={value => {if (!busy) setOpen(value);}}>
      <DialogContent><DialogHeader><DialogTitle>Scadenza della scheda</DialogTitle>
        <DialogDescription>La scheda resta utilizzabile dopo la scadenza.</DialogDescription></DialogHeader>
        <form className="grid gap-3" onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          try {await onSave(next||null,workout.expires_on??null);setOpen(false);}
          catch (reason) {setError(reason instanceof Error ? reason.message : 'Impossibile salvare la scadenza.');}
          finally {setBusy(false);}
        }}>
          <label className="field"><span>Valida fino al</span><input type="date" value={next} onChange={event=>setNext(event.target.value)} disabled={busy}/></label>
          <div className="settings-actions">{[4,6,8,12].map(weeks=><button key={weeks} type="button" className="btn btn-outline"
            disabled={busy} onClick={()=>setNext(addCalendarDays(today,weeks*7))}>{weeks} settimane</button>)}</div>
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary" disabled={busy}>Salva scadenza</button>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
