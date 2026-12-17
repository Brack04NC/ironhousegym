'use client';

import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {CalendarDays, ChevronRight, Play} from 'lucide-react';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import type {Workout} from '@/lib/gym-types';
import {sameWorkoutDays, workoutWeekdays, workoutWeekdayLabels, type WorkoutSchedule, type WorkoutWeekday} from '@/lib/workout-schedule';
import styles from './workout-schedule.module.css';

export function WorkoutScheduleDays({value, onChange, disabled = false}: {
  value: readonly WorkoutWeekday[];
  onChange: (days: WorkoutWeekday[]) => void;
  disabled?: boolean;
}) {
  return <fieldset className={styles.days} disabled={disabled}>
    <legend>Giorni di allenamento</legend>
    <div className={styles.dayOptions}>
      {workoutWeekdays.map(day => {
        const label = workoutWeekdayLabels[day];
        const selected = value.includes(day);
        const toggle = () => onChange(workoutWeekdays.filter(option => option === day ? !selected : value.includes(option)));
        return <button key={day} type="button" className={styles.day} aria-label={label}
          aria-pressed={selected} onClick={toggle}>
          {label.slice(0, 3)}
        </button>;
      })}
    </div>
  </fieldset>;
}

export function WorkoutScheduleBadges({schedule, today, isToday, pending, conflicted}: {
  schedule?: WorkoutSchedule | null;
  today?: WorkoutWeekday;
  isToday?:boolean;
  pending?: boolean;
  conflicted?: boolean;
}) {
  const days = schedule?.days ?? [];
  if (!days.length && !pending && !conflicted && !isToday) return null;

  return <span className={styles.badges}>
    {days.length > 0 && <span className={styles.badge}>
      <CalendarDays size={14} aria-hidden="true"/>
      {formatDays(days)}
    </span>}
    {(isToday??(today&&days.includes(today))) && <span className={styles.todayBadge}>Oggi</span>}
    {conflicted ? <span className={styles.syncBadge}>Giorni da verificare</span>
      : pending ? <span className={styles.syncBadge}>Giorni da sincronizzare</span> : null}
  </span>;
}

type ScheduleConflictDays = {local: readonly WorkoutWeekday[]; server: readonly WorkoutWeekday[]};

function formatDays(days: readonly WorkoutWeekday[]) {
  return days.length ? days.map(day => workoutWeekdayLabels[day]).join(' · ') : 'Nessun giorno';
}

export function WorkoutScheduleConflict({local, server, onLocal, onServer, disabled = false}: ScheduleConflictDays & {
  onLocal: () => void;
  onServer: () => void;
  disabled?: boolean;
}) {
  const headingId = useId();
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => {heading.current?.focus();}, []);

  return <section className={styles.conflict} aria-labelledby={headingId}>
    <p id={headingId} ref={heading} tabIndex={-1}>I giorni sono cambiati su un altro dispositivo.</p>
    <dl>
      <div><dt>I tuoi giorni</dt><dd>{formatDays(local)}</dd></div>
      <div><dt>Giorni online</dt><dd>{formatDays(server)}</dd></div>
    </dl>
    <div className={styles.conflictActions}>
      <button className="btn btn-outline" type="button" onClick={onServer} disabled={disabled}>Usa i giorni online</button>
      <button className="btn btn-primary" type="button" onClick={onLocal} disabled={disabled}>Mantieni i miei giorni</button>
    </div>
  </section>;
}

type SaveSchedule = (days: WorkoutWeekday[]) => void | false | Promise<void | false>;

type ScheduleDialogProps = {
  open: boolean;
  title: string;
  value: readonly WorkoutWeekday[];
  onOpenChange: (open: boolean) => void;
  onSave: SaveSchedule;
  focusAfterClose?: () => HTMLElement | null;
  conflict?: ScheduleConflictDays;
  onKeepLocal?: SaveSchedule;
  onUseServer?: () => void;
};

export function WorkoutScheduleDialog({open, title, value, onOpenChange, onSave, focusAfterClose,
  conflict, onKeepLocal, onUseServer}: ScheduleDialogProps) {
  const [saving, setSaving] = useState(false);
  const [conflictError, setConflictError] = useState('');
  const savingRef = useRef(false);

  function changeOpen(next: boolean) {
    if (savingRef.current) return;
    setConflictError('');
    onOpenChange(next);
  }

  async function save(days: WorkoutWeekday[], submit = onSave) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (await submit(days) !== false) onOpenChange(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function keepLocal() {
    if (!conflict) return;
    setConflictError('');
    void save([...conflict.local], onKeepLocal).catch(reason => {
      setConflictError(reason instanceof Error ? reason.message : 'Impossibile salvare i giorni.');
    });
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogContent showCloseButton={false} className={styles.dialog}
      onCloseAutoFocus={event => {
        const target = focusAfterClose?.();
        if (target?.isConnected) {
          event.preventDefault();
          target.focus({preventScroll: true});
        }
      }}>
      <DialogHeader className={styles.dialogHeader}>
        <DialogTitle>Pianifica allenamento</DialogTitle>
        <DialogDescription>{title}</DialogDescription>
      </DialogHeader>
      {open && (conflict ? <div className={styles.form}>
        <WorkoutScheduleConflict {...conflict} onLocal={keepLocal} onServer={onUseServer ?? (() => changeOpen(false))} disabled={saving}/>
        {conflictError && <p className={styles.error} role="alert">{conflictError}</p>}
        <div className={styles.dialogActions}>
          <button type="button" className="btn btn-quiet" onClick={() => changeOpen(false)} disabled={saving}>Annulla</button>
        </div>
      </div> : <WorkoutScheduleForm initialDays={value} saving={saving} onSave={save} onCancel={() => changeOpen(false)}/>)}
    </DialogContent>
  </Dialog>;
}

function WorkoutScheduleForm({initialDays, saving, onSave, onCancel}: {
  initialDays: readonly WorkoutWeekday[];
  saving: boolean;
  onSave: (days: WorkoutWeekday[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [days, setDays] = useState<WorkoutWeekday[]>(() => [...initialDays]);
  const [error, setError] = useState('');
  const changed = !sameWorkoutDays(days, initialDays);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || saving) return;
    setError('');
    try {
      await onSave(days);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile salvare i giorni.');
    }
  }

  return <form className={styles.form} onSubmit={submit} aria-busy={saving}>
    <WorkoutScheduleDays value={days} onChange={next => {setDays(next); setError('');}} disabled={saving}/>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.dialogActions}>
      <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={saving}>Annulla</button>
      <button className="btn btn-primary" type="submit" disabled={!changed || saving}>
        {saving ? 'Salvataggio…' : 'Salva giorni'}
      </button>
    </div>
  </form>;
}

export type TodayWorkout = {
  workout: Workout;
  exerciseCount: number;
  resume: boolean;
  sourceDate?:string;
  inProgress?:boolean;
  otherLocalSession?:boolean;
  pending?: boolean;
  conflicted?: boolean;
};

export function TodayWorkouts({weekday, workouts, onLaunch, onOpen}: {
  weekday: WorkoutWeekday;
  workouts: readonly TodayWorkout[];
  onLaunch: (workout: Workout,sourceDate?:string) => void;
  onOpen: (workout: Workout) => void;
}) {
  const headingId = useId();
  if (!workouts.length) return null;

  return <section className={styles.today} aria-labelledby={headingId}>
    <header className={styles.todayHeader}>
      <span className={styles.todayIcon}><CalendarDays size={20} aria-hidden="true"/></span>
      <h2 id={headingId}>Allenamento di oggi</h2>
      <span className={styles.todayDay}>{workoutWeekdayLabels[weekday]}</span>
    </header>
    <ul className={styles.todayList}>
      {workouts.map(({workout, exerciseCount, resume, pending, conflicted, sourceDate,inProgress,otherLocalSession},index) => {
        const launchLabel = resume ? 'Riprendi allenamento' : 'Avvia allenamento';
        const workoutKind = workout.official ? 'Scheda ufficiale'
          : workout.variant_of_workout_id ? 'Variante personale' : 'Scheda personale';
        return <li key={workout.id+(sourceDate??'')} className={styles.todayWorkout}>
          <div className={styles.todayWorkoutText}>
            <h3>{workout.title}</h3>
            <p>{workoutKind} · {exerciseCount} {exerciseCount === 1 ? 'esercizio' : 'esercizi'}</p>
            {inProgress&&!resume&&<p>Allenamento in corso</p>}
            <WorkoutScheduleBadges pending={pending} conflicted={conflicted}/>
          </div>
          <div className={styles.todayActions}>
            {(resume||!inProgress&&!otherLocalSession)&&<button type="button" className="btn btn-primary" id={`today-launch-${workout.id}`+(workouts.findIndex(item=>item.workout.id===workout.id)===index?'':'-'+sourceDate)}
              aria-label={`${launchLabel} ${workout.title}`} onClick={() => onLaunch(workout,sourceDate)}>
              <Play size={16} aria-hidden="true"/>{launchLabel}
            </button>}
            <button type="button" className="btn btn-outline"
              aria-label={`Apri scheda ${workout.title}`} onClick={() => onOpen(workout)}>
              Apri scheda<ChevronRight size={17} aria-hidden="true"/>
            </button>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
