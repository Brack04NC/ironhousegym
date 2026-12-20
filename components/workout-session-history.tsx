'use client';

import {useEffect, useState} from 'react';
import {History} from 'lucide-react';
import type {Entry, Exercise} from '@/lib/gym-types';
import {formatWorkoutTime} from '@/lib/workout-session';
import {
  workoutSessionComparison, type WorkoutSessionCursor, type WorkoutSessionDetail, type WorkoutSessionHistoryPage,
  type WorkoutSessionStatus, type WorkoutSessionSummary,
} from '@/lib/workout-session-history';

const labels: Record<WorkoutSessionStatus, string> = {
  in_progress: 'In corso', completed: 'Completato', partial: 'Parziale', interrupted: 'Interrotto',
};
const date = new Intl.DateTimeFormat('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'medium', timeStyle: 'short'});
const number = new Intl.NumberFormat('it-IT', {maximumFractionDigits: 2, signDisplay: 'auto'});
type SessionDetails = {session: WorkoutSessionDetail; previous: WorkoutSessionDetail | null};

async function readDetails(id: string, signal: AbortSignal): Promise<SessionDetails> {
  const response = await fetch('/api/gym?sessionDetail=' + encodeURIComponent(id), {cache: 'no-store', signal});
  if (!response.ok) throw new Error('Sessione non disponibile. Riprova.');
  return await response.json() as SessionDetails;
}

export async function readOpenWorkoutSession(workoutId: string, sessionId: string | undefined, signal: AbortSignal) {
  if (!sessionId) {
    const params = new URLSearchParams({sessionHistory: '1', workoutId, activeOnly: '1'});
    const response = await fetch('/api/gym?' + params, {cache: 'no-store', signal});
    if (!response.ok) throw new Error('Impossibile controllare le sessioni in corso.');
    const {sessions} = await response.json() as WorkoutSessionHistoryPage;
    sessionId = sessions.find(row => row.status === 'in_progress')?.id;
    if (!sessionId) return;
  }
  const {session} = await readDetails(sessionId, signal);
  if (session.id !== sessionId || session.workoutId !== workoutId) throw new Error('La sessione non corrisponde alla scheda.');
  return session;
}

export async function readPreviousWorkoutSession(workoutId: string, sessionId: string | undefined, signal: AbortSignal, startedAt?: string) {
  // Use the cursor so an older resumed session cannot compare against later
  // workouts. This also works while a newly started session is still queued.
  const params = new URLSearchParams({sessionHistory: '1', workoutId, completedOnly: '1'});
  if (sessionId && startedAt) {
    params.set('before', startedAt);
    params.set('beforeId', sessionId);
  }
  const response = await fetch('/api/gym?' + params, {cache:'no-store',signal});
  if (!response.ok) return undefined;
  const {sessions} = await response.json() as WorkoutSessionHistoryPage;
  const latest = sessions.find(session => session.status === 'completed' || session.status === 'partial');
  return latest ? (await readDetails(latest.id,signal)).session : undefined;
}

function SessionMetrics({summary}: {summary: WorkoutSessionSummary}) {
  return <dl className="grid gap-3 sm:grid-cols-3">
    <div><dt>Durata</dt><dd>{summary.durationMs == null ? 'In corso' : formatWorkoutTime(summary.durationMs)}</dd></div>
    <div><dt>Esercizi</dt><dd>{summary.completedExercises}/{summary.plannedExercises}</dd></div>
    <div><dt>Serie</dt><dd>{summary.completedSeries}/{summary.plannedSeries}</dd></div>
    <div><dt>Volume</dt><dd>{number.format(summary.volume)} kg</dd></div>
    {summary.durationSeconds > 0 && <div><dt>Durate registrate</dt><dd>{formatWorkoutTime(summary.durationSeconds * 1000)}</dd></div>}
    <div><dt>Parziali</dt><dd>{summary.lapCount}</dd></div>
  </dl>;
}

export function WorkoutSessionDetails({sessionId, cached, offline = false, entries = [], exerciseNames, compact = false}: {
  sessionId: string; cached?: WorkoutSessionSummary; offline?: boolean; entries?: Entry[]; compact?: boolean;
  exerciseNames?: ReadonlyMap<string, Pick<Exercise,'name'>>;
}) {
  const [detail, setDetail] = useState<SessionDetails>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    void readDetails(sessionId, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setDetail(result);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError('Impossibile caricare il dettaglio online.');
    });
    return () => controller.abort();
  }, [sessionId, offline, retry]);
  const current = detail?.session.id === sessionId ? detail : undefined;
  const summary = current?.session ?? cached;
  const measurements = current?.session.entries ?? entries.filter(entry => entry.session_id === sessionId);
  const Heading = compact ? 'h2' : 'h4';
  const comparison = current?.previous ? workoutSessionComparison(current.session, current.previous) : [];
  return <div className="grid gap-4">
    {summary && <><p>{labels[summary.status]}</p><SessionMetrics summary={summary}/></>}
    {error && !offline && <div role="status">{error} <button type="button" className="btn btn-outline"
      onClick={() => setRetry(value => value + 1)}>Riprova</button></div>}
    {offline && <p>Dettaglio disponibile nella copia del dispositivo. Record e confronto si aggiornano online.</p>}
    {current && current.session.records.length > 0 && <section>
      <Heading>Record della sessione</Heading>
      <ul>{current.session.records.map(record => <li key={record.exerciseId}>{record.name} · {number.format(record.weight)} kg</li>)}</ul>
    </section>}
    {!compact && measurements.length > 0 && <section>
      <Heading>Registrazioni</Heading>
      <ul>{measurements.map(entry => {
        const planned = current?.session.plan.find(item => item.id === entry.workout_item_id);
        return <li key={entry.id} className="py-1">
          <strong>{planned?.name ?? exerciseNames?.get(entry.exercise_id)?.name ?? 'Esercizio'}</strong>
          {entry.kind === 'timed_set' && entry.note && <> · {entry.note}</>}
          {planned?.originalName && <small> · alternativa a {planned.originalName}</small>}
          {entry.series_number != null && <> · Serie {entry.series_number}</>}
          {!!entry.series_step && <> · Drop {entry.series_step}</>}
          {entry.kind === 'weight' ? <> · {number.format(entry.weight)} kg × {entry.reps}</> :
            entry.duration != null && <> · {formatWorkoutTime(entry.duration * 1000, entry.kind === 'timed_set')}</>}
          {entry.rpe != null && <> · RPE {number.format(entry.rpe)}</>}
          {entry.rir != null && <> · RIR {entry.rir}</>}
        </li>;
      })}</ul>
    </section>}
    {current && <section>
      <Heading>Confronto con l’ultima sessione</Heading>
      {comparison.length ? <ul>{comparison.map(row => <li key={row.entry.id} className="py-1">
        <strong>{row.name}</strong> · Serie {row.entry.series_number}
        {!!row.entry.series_step && <> · Drop {row.entry.series_step}</>}
        {' · '}{number.format(row.previous.weight)} kg × {row.previous.reps}
        {' → '}{number.format(row.entry.weight)} kg × {row.entry.reps}
        {' · '}{row.weightDifference > 0 ? '+' : ''}{number.format(row.weightDifference)} kg
        {' · '}{row.repsDifference > 0 ? '+' : ''}{row.repsDifference} rip.
      </li>)}</ul> : <p>Non ci sono ancora serie equivalenti da confrontare.</p>}
    </section>}
  </div>;
}

export function WorkoutSessionHistory({owner, offline, sessions = [], entries, exerciseNames, onResume}: {
  owner: string; offline: boolean; sessions?: WorkoutSessionSummary[]; entries?: Entry[]; onResume?: (session: WorkoutSessionSummary) => void;
  exerciseNames?: ReadonlyMap<string, Pick<Exercise,'name'>>;
}) {
  const [page, setPage] = useState<{owner:string;sessions:WorkoutSessionSummary[];next:WorkoutSessionCursor|null}>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [request, setRequest] = useState<{cursor?: WorkoutSessionCursor}>({});
  useEffect(() => {
    if (offline) return;
    const params = new URLSearchParams({sessionHistory: '1'});
    if (request.cursor) {
      params.set('before', request.cursor.before);
      params.set('beforeId', request.cursor.beforeId);
    }
    const controller = new AbortController();
    void fetch('/api/gym?' + params, {cache: 'no-store', signal: controller.signal}).then(response => {
      if (!response.ok) throw new Error();
      return response.json() as Promise<WorkoutSessionHistoryPage>;
    }).then(result => {
      if (controller.signal.aborted) return;
      setPage(previous => ({
        owner, next: result.next,
        sessions: request.cursor && previous?.owner === owner
          ? [...previous.sessions.filter(session => !result.sessions.some(row => row.id === session.id)), ...result.sessions]
          : result.sessions,
      }));
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted) setError('Impossibile caricare lo storico online.');
    });
    return () => controller.abort();
  }, [owner, offline, request]);
  const remote = !offline && page?.owner === owner ? page : undefined;
  const list = [...sessions.filter(session => !remote?.sessions.some(row => row.id === session.id)), ...remote?.sessions ?? []]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const summary = list.find(session => session.id === selected);
  const open = summary && <WorkoutSessionDetails key={summary.id} sessionId={summary.id} cached={summary} entries={entries}
    exerciseNames={exerciseNames} offline={offline}/>;
  return <section className="panel settings-card" aria-labelledby="session-history-heading">
    <h2 id="session-history-heading"><History size={19} aria-hidden="true"/>Storico delle sessioni</h2>
    {error && !offline && <p role="status">{error} <button type="button" className="btn btn-outline" onClick={() => setRequest({})}>Riprova</button></p>}
    {summary ? <>
      <button type="button" className="btn btn-outline" onClick={() => setSelected('')}>Torna allo storico</button>
      <h3>{summary.title}</h3>
      <p><time dateTime={summary.startedAt}>{date.format(new Date(summary.startedAt))}</time></p>
      {open}
      {summary.status === 'in_progress' && onResume && <button type="button" className="btn btn-primary"
        onClick={() => onResume(summary)}>Riprendi o termina la sessione</button>}
    </> : <>
      {!list.length && <p>{offline || remote || error ? 'Nessuna sessione salvata. Le registrazioni precedenti sono in Esercizi e record.' : 'Caricamento delle sessioni…'}</p>}
      <ul className="divide-y divide-border">{list.map(session => <li key={session.id}>
        <button type="button" className="flex w-full flex-wrap justify-between gap-2 py-3 text-left" onClick={() => setSelected(session.id)}>
          <strong>{session.title}</strong>
          <time dateTime={session.startedAt}>{date.format(new Date(session.startedAt))}</time>
          <span>{labels[session.status]}</span>
        </button>
      </li>)}</ul>
      {remote?.next && <button type="button" className="btn btn-outline" onClick={() => setRequest({cursor:remote.next!})}>Carica altre sessioni</button>}
    </>}
  </section>;
}
