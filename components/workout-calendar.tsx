'use client';
import {useId,useRef,useState,type ReactNode} from 'react';
import {Bell,CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {addCalendarDays,formatMemberExpiryDate} from '@/lib/member-expiry';
import type {Workout} from '@/lib/gym-types';
import {ChangedCalendarOccurrence,defaultWorkoutReminderTime,deriveWorkoutOccurrences,occurrenceKey,shiftedCalendarMonth,startOfCalendarWeek,
  type CalendarChange,type CalendarException,type CalendarOccurrence,type CalendarSession,type WorkoutCalendarState,type WorkoutReminderSettings} from '@/lib/workout-calendar';
import styles from './workout-calendar.module.css';

const stateLabels:Record<CalendarOccurrence['state'],string>={
  planned:'Programmato',completed:'Completato',partial:'Parziale',interrupted:'Interrotto','in-progress':'In corso',missed:'Saltato',skipped:'Saltato',moved:'Spostato',
};
const dayLabel=new Intl.DateTimeFormat('it-IT',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
const monthLabel=new Intl.DateTimeFormat('it-IT',{month:'long',year:'numeric',timeZone:'UTC'});
const weekdays=['Lun','Mar','Mer','Gio','Ven','Sab','Dom'];
const dayAtUtc=(day:string)=>new Date(day+'T00:00:00Z');

type CalendarProps={
  today:string; workouts:readonly Workout[]; sessionSummaries?:readonly CalendarSession[]; calendar?:WorkoutCalendarState;
  offline:boolean; canSave:boolean; history:ReactNode; resumeSlots?:ReadonlyMap<string,string|undefined>;
  onSave:(change:CalendarChange)=>Promise<unknown>; onOpen:(id:string)=>void; onLaunch:(id:string,sourceDate:string)=>void;
};

export function WorkoutCalendar({today,workouts,sessionSummaries,calendar,offline,canSave,history,resumeSlots,onSave,onOpen,onLaunch}:CalendarProps){
  const [tab,setTab]=useState<'calendar'|'history'>('calendar');
  const [mode,setMode]=useState<'week'|'month'>('week');
  const [selected,setSelected]=useState(today);
  const [editing,setEditing]=useState<CalendarOccurrence>();
  const trigger=useRef<HTMLButtonElement>(null);
  const calendarView=useRef<HTMLElement>(null);
  function restoreFocus(){
    if(trigger.current?.isConnected&&!trigger.current.disabled){trigger.current.focus();return;}
    if(!calendarView.current||!editing)return;
    const key=occurrenceKey(editing.workoutId,editing.sourceDate);
    const controls=calendarView.current.querySelectorAll<HTMLButtonElement>('button[data-occurrence]:enabled');
    const matches=Array.from(controls).filter(control=>control.dataset.occurrence===key);
    const replacement=matches.find(control=>control.closest('[data-selected-day]'))??matches[0];
    (replacement??calendarView.current.querySelector<HTMLElement>('[data-selected-day] h3'))?.focus();
  }
  const period=mode==='week'?startOfCalendarWeek(selected):shiftedCalendarMonth(selected,0);
  const start=mode==='week'?period:startOfCalendarWeek(period);
  const end=mode==='week'?addCalendarDays(start,6):addCalendarDays(start,41);
  const days=Array.from({length:mode==='week'?7:42},(_,index)=>addCalendarDays(start,index));
  const occurrences=tab==='calendar'?deriveWorkoutOccurrences(workouts,calendar,start,end,today,sessionSummaries??calendar?.sessions):[];
  const label=mode==='week'?`${dayLabel.format(dayAtUtc(start))} – ${dayLabel.format(dayAtUtc(end))} ${end.slice(0,4)}`:monthLabel.format(dayAtUtc(period));
  const minimum=calendar?.earliestDate;
  const previous=mode==='week'?addCalendarDays(period,-7):shiftedCalendarMonth(period,-1);
  const previousEnd=addCalendarDays(period,-1);
  const maxBound=selected.slice(0,4)==='9999';
  const heading=useId();
  return <section ref={calendarView} className={styles.calendar} aria-labelledby={heading}>
    <h2 id={heading} className="sr-only">Calendario e storico</h2>
    <div className={styles.actions} role="group" aria-label="Calendario e storico">
      <button className="btn btn-outline" type="button" aria-pressed={tab==='calendar'} onClick={()=>setTab('calendar')}>Vista calendario</button>
      <button className="btn btn-outline" type="button" aria-pressed={tab==='history'} onClick={()=>setTab('history')}>Storico delle sessioni</button>
    </div>
    {tab==='history'?history:<>
      <div className="panel settings-card">
        <div className={styles.toolbar}>
          <div className={styles.actions}>
            <button type="button" className="btn btn-outline" aria-label={mode==='week'?'Settimana precedente':'Mese precedente'}
              disabled={Boolean(minimum&&previousEnd<minimum)||selected.slice(0,4)==='0001'} onClick={()=>setSelected(previous)}>
              <ChevronLeft size={17} aria-hidden="true"/>
            </button>
            <strong aria-live="polite">{label}</strong>
            <button type="button" className="btn btn-outline" aria-label={mode==='week'?'Settimana successiva':'Mese successivo'}
              disabled={maxBound} onClick={()=>setSelected(mode==='week'?addCalendarDays(period,7):shiftedCalendarMonth(period,1))}>
              <ChevronRight size={17} aria-hidden="true"/>
            </button>
          </div>
          <div className={styles.actions} aria-label="Vista del calendario" role="group">
            <button type="button" className="btn btn-outline" onClick={()=>setSelected(today)}>Torna a oggi</button>
            <button type="button" className="btn btn-outline" aria-pressed={mode==='week'} onClick={()=>setMode('week')}>Settimana</button>
            <button type="button" className="btn btn-outline" aria-pressed={mode==='month'} onClick={()=>setMode('month')}>Mese</button>
          </div>
        </div>
        {mode==='month'&&<div className={styles.grid} role="group" aria-label="Scegli un giorno">
          {weekdays.map(day=><span className={styles.weekday} key={day}>{day}</span>)}
          {days.map(date=>{
            const count=occurrences.filter(occurrence=>occurrence.date===date).length;
            return <button type="button" key={date} className={styles.date} aria-label={`${dayLabel.format(dayAtUtc(date))}, ${count} allenamenti`}
                data-outside={date.slice(0,7)!==period.slice(0,7)||undefined} aria-current={date===today?'date':undefined}
                aria-pressed={date===selected} onClick={()=>setSelected(date)}>
              {Number(date.slice(8))}{count>0&&<small aria-hidden="true">{count}</small>}
            </button>;
          })}
        </div>}
      </div>
      {(mode==='month'?[selected]:days).map(date=><section className={styles.day} key={date} data-selected-day={date===selected||undefined} aria-label={formatMemberExpiryDate(date)}>
        <h3 tabIndex={-1}>{dayLabel.format(dayAtUtc(date))}{date===today&&<small>Oggi</small>}</h3>
        <div className={styles.occurrences}>
          {occurrences.filter(occurrence=>occurrence.date===date).map((occurrence,index)=>{
            const workout=workouts.find(item=>item.id===occurrence.workoutId);
            const localSource=resumeSlots?.get(occurrence.workoutId);
            const canResume=!!resumeSlots?.has(occurrence.workoutId)&&(!localSource||localSource===occurrence.sourceDate);
            const launchable=workout&&!workout.archived&&(
              occurrence.state==='planned'&&date===today&&(!localSource||canResume)||
              occurrence.state==='in-progress'&&canResume);

            const changeable=workout&&!occurrence.readOnly&&(occurrence.state==='planned'||occurrence.state==='moved'||occurrence.state==='skipped');
            return <article className={styles.occurrence} key={occurrenceKey(occurrence.workoutId,occurrence.sourceDate)+':'+index}>
              <div><h4>{occurrence.title}</h4>
                <span data-state={occurrence.state} className={styles.state}>{stateLabels[occurrence.state]}</span>
                {occurrence.state==='moved'&&occurrence.exception?.targetDate&&<p>Al {formatMemberExpiryDate(occurrence.exception.targetDate)}</p>}
                {occurrence.state==='planned'&&occurrence.sourceDate!==date&&<p>Spostato dal {formatMemberExpiryDate(occurrence.sourceDate)}</p>}
              </div>
              <div className={styles.actions}>
                {launchable&&<button type="button" className="btn btn-primary" onClick={()=>onLaunch(occurrence.workoutId,occurrence.sourceDate)}>
                  {canResume?'Riprendi':'Avvia'}</button>}
                {workout&&!workout.archived&&<button type="button" className="btn btn-outline" onClick={()=>onOpen(workout.id)}>Apri scheda</button>}
                {changeable&&<button type="button" className="btn btn-outline" disabled={!canSave}
                  data-occurrence={occurrenceKey(occurrence.workoutId,occurrence.sourceDate)}
                  onClick={event=>{trigger.current=event.currentTarget;setEditing(occurrence);}}>
                  {occurrence.state==='planned'?'Sposta o modifica':'Gestisci spostamento'}</button>}
              </div>
            </article>;
          })}
          {!occurrences.some(occurrence=>occurrence.date===date)&&<p className={styles.rest}>{minimum&&date<minimum?'Calendario non disponibile':'Riposo'}</p>}
        </div>
      </section>)}
    </>}
    {editing&&<OccurrenceDialog occurrence={editing} offline={offline} today={today} restoreFocus={restoreFocus}
      onSave={async change=>{
        await onSave(change);
        if(editing.date!==editing.sourceDate)setSelected(change.targetDate??editing.sourceDate);
      }} onClose={()=>setEditing(undefined)}/>}
  </section>;
}

function OccurrenceDialog({occurrence,offline,today,onSave,onClose,restoreFocus}:{
  occurrence:CalendarOccurrence; offline:boolean; today:string; onSave:CalendarProps['onSave']; onClose:()=>void; restoreFocus:()=>void;
}){
  const option=occurrence.exception;
  const reminderLabel=useId();
  const [date,setDate]=useState(option?.targetDate&&option.targetDate>=today?option.targetDate:occurrence.sourceDate>=today?occurrence.sourceDate:today);
  const [mode,setMode]=useState(option?.reminder===''?'off':option?.reminder?'time':'inherit');
  const [time,setTime]=useState(option?.reminder||defaultWorkoutReminderTime);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [conflict,setConflict]=useState<{remote:CalendarException|null;change:CalendarChange}>();
  async function submitChange(change:CalendarChange){
    if(saving)return;
    setSaving(true);setError('');
    try{
      await onSave(change);
      onClose();
    }catch(cause){
      if(cause instanceof ChangedCalendarOccurrence)setConflict({remote:cause.remote,change});
      else setError(cause instanceof Error?cause.message:'Impossibile salvare la data.');
    }finally{setSaving(false);}
  }
  function save(targetDate:string|null,reset=false){
    return submitChange({
      action:'workout-occurrence',workoutId:occurrence.workoutId,sourceDate:occurrence.sourceDate,targetDate,
      expectedRevision:option?.revision??null,reminder:reset?null:mode==='off'?'':mode==='time'?time:null,
    });
  }
  const dateDescription=(date:string|null)=>date===null?'Allenamento saltato':formatMemberExpiryDate(date);
  const reminderDescription=(reminder:string|null)=>reminder===null?'Orario predefinito':reminder===''?'Promemoria disattivato':reminder;
  return <Dialog open onOpenChange={open=>{if(!open&&!saving)onClose();}}>
    <DialogContent onCloseAutoFocus={event=>{event.preventDefault();restoreFocus();}}>
      <DialogHeader><DialogTitle>Modifica allenamento</DialogTitle>
        <DialogDescription>{occurrence.title} · data originale {formatMemberExpiryDate(occurrence.sourceDate)}</DialogDescription>
      </DialogHeader>
      {conflict?<div className={styles.form}>
        <p role="alert">Questa data è stata modificata su un altro dispositivo.</p>
        <dl>
          <dt><strong>La tua modifica</strong></dt>
          <dd>{dateDescription(conflict.change.targetDate)} · {reminderDescription(conflict.change.reminder)}</dd>
          <dt><strong>Online</strong></dt>
          <dd>{dateDescription(conflict.remote?conflict.remote.targetDate:occurrence.sourceDate)} · {reminderDescription(conflict.remote?.reminder??null)}</dd>
        </dl>
        {error&&<p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="button" className="btn btn-primary" disabled={saving}
            onClick={()=>void submitChange({...conflict.change,expectedRevision:conflict.remote?.revision??null})}>Mantieni la mia modifica</button>
          <button type="button" className="btn btn-outline" disabled={saving} onClick={onClose}>Usa la data online</button>
        </div>
      </div>:<form className={styles.form} onSubmit={event=>{event.preventDefault();void save(date);}}>
        <label>Nuova data<input required type="date" min={today} max="9999-12-30" value={date} onChange={event=>setDate(event.target.value)} disabled={saving}/></label>
        <label><span id={reminderLabel}>Promemoria</span>
          <select aria-labelledby={reminderLabel} value={mode} onChange={event=>setMode(event.target.value)} disabled={saving}>
            <option value="inherit">Usa la preferenza della scheda</option><option value="time">Scegli orario</option>
            <option value="off">Disattiva per questa data</option>
          </select>
        </label>
        {mode==='time'&&<label>Ora italiana<input required type="time" value={time} onChange={event=>setTime(event.target.value)} disabled={saving}/></label>}
        {offline&&<p>Il promemoria viene aggiornato appena la modifica raggiunge il server.</p>}
        {error&&<p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="submit" className="btn btn-primary" disabled={saving}>Salva data</button>
          {option&&<button type="button" className="btn btn-outline" disabled={saving} onClick={()=>void save(occurrence.sourceDate,true)}>Ripristina data originale</button>}
          {occurrence.state!=='skipped'&&<button type="button" className="btn btn-outline" disabled={saving} onClick={()=>void save(null)}>Salta allenamento</button>}
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={saving}>Annulla</button>
        </div>
      </form>}
    </DialogContent>
  </Dialog>;
}

export function WorkoutCalendarOverview({today,calendar,workouts,sessions,onOpen}:{
  today:string;calendar?:WorkoutCalendarState;workouts:readonly Workout[];sessions?:readonly CalendarSession[];onOpen:()=>void;
}){
  if(!workouts.some(workout=>!workout.archived&&workout.schedule?.days.length)&&!calendar?.exceptions.length)return null;
  const start=startOfCalendarWeek(today);
  const through=addCalendarDays(start,6);
  const week=deriveWorkoutOccurrences(workouts,calendar,start,through,today,sessions??calendar?.sessions);
  const next=deriveWorkoutOccurrences(workouts,calendar,addCalendarDays(today,1),addCalendarDays(today,14),today,sessions??calendar?.sessions)
    .find(occurrence=>occurrence.state==='planned');
  const completed=week.filter(occurrence=>occurrence.state==='completed').length;
  const planned=week.filter(occurrence=>!occurrence.unplanned&&occurrence.state!=='moved').length;
  return <section className={`panel ${styles.overview}`}>
    <div><h2><CalendarDays size={18} aria-hidden="true"/>La tua settimana</h2><p>{completed} completati · {planned} in programma</p>
      {next&&<p>Prossimo allenamento · {next.title} · {dayLabel.format(dayAtUtc(next.date))}</p>}
    </div>
    <button className="btn btn-outline" type="button" onClick={onOpen}>Apri calendario</button>
  </section>;
}

export function WorkoutCalendarSettings({workouts,offline,owner}:{workouts:readonly Workout[];offline:boolean;owner:string}){
  const [settings,setSettings]=useState<WorkoutReminderSettings>();
  const workoutLabel=useId();
  const workoutTimeLabel=useId();
  const [workoutId,setWorkoutId]=useState('');
  const [accountTime,setAccountTime]=useState(defaultWorkoutReminderTime);
  const [mode,setMode]=useState('inherit');
  const [time,setTime]=useState(defaultWorkoutReminderTime);
  const [feedback,setFeedback]=useState('');
  const [loading,setLoading]=useState(false);
  const active=workouts.filter(workout=>!workout.archived);
  function choose(id:string,next=settings){
    setWorkoutId(id);
    const value=next?.workouts[id];
    setMode(value===''?'off':value?'time':'inherit');
    setTime(value||next?.time||defaultWorkoutReminderTime);
  }
  async function request(body?:Record<string,unknown>){
    setLoading(true);setFeedback('');
    try{
      const response=await fetch(body?'/api/gym':'/api/gym?'+new URLSearchParams({calendarReminders:'1',member:owner}),{
        method:body?'POST':'GET',cache:'no-store',
        ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,action:'workout-reminder-settings',expectedMemberId:owner})}:{}),
      });
      const result=await response.json() as WorkoutReminderSettings&{error?:string};
      if(!response.ok||!result.time)throw new Error(result.error||'Promemoria non disponibili.');
      setSettings(result);setAccountTime(result.time);choose(workoutId,result);
      if(body)setFeedback('Preferenze salvate.');
    }catch(cause){setFeedback(cause instanceof Error?cause.message:'Impossibile caricare le preferenze.');}
    finally{setLoading(false);}
  }
  return <section className="panel settings-card">
    <h2><Bell size={19} aria-hidden="true"/>Orari degli allenamenti</h2>
    <p>Attiva “Allenamenti in programma” nelle notifiche del dispositivo per ricevere i promemoria.</p>
    {offline?<p>Connettiti per gestire gli orari dei promemoria.</p>:!settings?<div className={styles.actions}>
      <button type="button" className="btn btn-outline" disabled={loading} onClick={()=>void request()}>Imposta orari dei promemoria</button>
    </div>:<>
      <form className={styles.form} onSubmit={e=>{e.preventDefault();void request({scope:'account',time:accountTime});}}>
        <label>Orario predefinito · ora italiana<input required type="time" value={accountTime} onChange={e=>setAccountTime(e.target.value)}/></label>
        <button type="submit" className="btn btn-outline" disabled={loading}>Salva orario predefinito</button>
      </form>
      {active.length>0&&<form className={styles.form} onSubmit={e=>{e.preventDefault();void request({scope:'workout',workoutId,time:mode==='off'?'':mode==='time'?time:null});}}>
        <label><span id={workoutLabel}>Scheda</span><select aria-labelledby={workoutLabel} value={workoutId} onChange={e=>choose(e.target.value)}>
          <option value="">Scegli una scheda</option>{active.map(w=><option key={w.id} value={w.id}>{w.title}</option>)}
        </select></label>
        {workoutId&&<>
          <label><span id={workoutTimeLabel}>Orario per scheda</span><select aria-labelledby={workoutTimeLabel} value={mode} onChange={e=>setMode(e.target.value)}>
            <option value="inherit">Usa l’orario predefinito</option><option value="time">Scegli orario</option><option value="off">Disattiva</option>
          </select></label>
          {mode==='time'&&<label>Ora italiana<input required type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>}
          <button type="submit" className="btn btn-outline" disabled={loading}>Salva promemoria scheda</button>
        </>}
      </form>}
    </>}
    {feedback&&<p role="status">{feedback}</p>}
  </section>;
}
