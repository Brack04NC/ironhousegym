'use client';

import {useEffect, useId, useRef, useState} from 'react';
import {Download, FileUp} from 'lucide-react';
import {ExercisePicker} from '@/components/exercise-picker';
import {WorkoutRecipientPicker} from '@/components/workout-recipient-picker';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger} from '@/components/ui/dialog';
import type {Exercise, GymData, Machine, Member, WorkoutRecipient} from '@/lib/gym-types';
import {WARMUP_EXERCISE_ID} from '@/lib/gym-types';
import {warmupMinutes} from '@/lib/workout-duration';
import {parseWorkoutCsv, workoutCsvCatalog, workoutCsvFileLimit, workoutCsvMatches, workoutCsvTemplate, type WorkoutCsv} from '@/lib/workout-csv';
import {parseWorkoutProgramFile} from '@/lib/workout-program-file';
import type {WorkoutItemAdvanced} from '@/lib/workout-advanced';
import {WorkoutProgramDetails} from '@/components/workout-program-details';
import {hasStaffCapability} from '@/lib/staff-roles';

export type ImportedWorkoutDraft = {
  memberId: string;
  recipient?: WorkoutRecipient;
  official: boolean;
  title: string;
  description: string;
  items: Array<{
    type: 'free' | 'machine';
    exerciseId: string;
    machineId: string;
    sets: string;
    reps: string;
    weight: string;
    notes: string;
    description: string;
    advanced?:WorkoutItemAdvanced|null;
  }>;
};

type Props = {
  member: Member;
  recipientRevision: number;
  exercises: Exercise[];
  machines: Machine[];
  offline: boolean;
  onDraft: (draft: ImportedWorkoutDraft, exercises: Exercise[], trigger: HTMLButtonElement | null) => void;
};

type Catalog = {exercises: Exercise[]; machines: Machine[]};
type RemoteCatalog = {id: string; data: Catalog} | {id: string; error: string};
const template = 'data:text/csv;charset=utf-8,' + encodeURIComponent(workoutCsvTemplate);
const weightFormat = new Intl.NumberFormat('it-IT', {maximumFractionDigits: 8});

export function WorkoutCsvImport({member, recipientRevision, exercises, machines, offline, onDraft}: Props) {
  const id = useId();
  const readRevision = useRef(0);
  const handingOff = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [official, setOfficial] = useState(false);
  const [recipient, setRecipient] = useState<WorkoutRecipient>();
  const [csv, setCsv] = useState<WorkoutCsv>();
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [remoteCatalog, setRemoteCatalog] = useState<RemoteCatalog>();
  const [requestNumber, setRequestNumber] = useState(0);
  const [choices, setChoices] = useState<Record<number, string>>({});

  const targetId = official ? recipient?.id : member.id;

  useEffect(() => {
    if (!open || offline || !targetId || targetId === member.id) return;
    const request = new AbortController();
    async function loadCatalog(id: string) {
      const params = new URLSearchParams({member:id,compact:'1',snapshot:'1'});
      const response = await fetch('/api/gym?' + params, {signal: request.signal, cache: 'no-store'});
      if (!response.ok) throw new Error('Impossibile caricare il catalogo dell’iscritto.');
      const data: GymData = await response.json();
      if (data.member?.id !== member.id || data.selectedMember?.id !== id) {
        throw new Error('L’account o l’iscritto selezionato è cambiato.');
      }
      if (!request.signal.aborted) setRemoteCatalog({id, data: {exercises: data.exercises, machines: data.machines}});
    }
    void loadCatalog(targetId).catch(reason => {
      if (!request.signal.aborted) {
        setRemoteCatalog({id: targetId, error: reason instanceof TypeError
          ? 'Controlla la connessione e riprova a caricare il catalogo.' : reason.message});
      }
    });
    return () => request.abort();
  }, [member.id, offline, open, requestNumber, targetId]);

  function reset() {
    readRevision.current++;
    setCsv(undefined);
    setFileName('');
    setReading(false);
    setFileErrors([]);
    setOfficial(false);
    setRecipient(undefined);
    setRemoteCatalog(undefined);
    setChoices({});
  }

  function changeRecipient(next?: WorkoutRecipient) {
    setRecipient(next);
    setRemoteCatalog(undefined);
    setChoices({});
  }

  async function readFile(file: File) {
    const revision = ++readRevision.current;
    setCsv(undefined);
    setFileName(file.name);
    setChoices({});
    setFileErrors([]);
    if (file.size > workoutCsvFileLimit) {
      setFileErrors(['Scegli un file CSV o JSON fino a 150 kB.']);
      return;
    }
    setReading(true);
    try {
      const bytes = await file.arrayBuffer();
      if (readRevision.current !== revision) return;
      const source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
      const result = /\.json$/i.test(file.name)||source.trimStart().startsWith('{')?parseWorkoutProgramFile(source):parseWorkoutCsv(source);
      if (result.ok) setCsv(result.workout);
      else setFileErrors(result.errors);
    } catch (reason) {
      if (readRevision.current === revision) {
        setFileErrors([reason instanceof TypeError ? 'Salva il file CSV con codifica UTF-8.' : 'Impossibile leggere il file.']);
      }
    } finally {
      if (readRevision.current === revision) setReading(false);
    }
  }

  const remote = remoteCatalog?.id === targetId ? remoteCatalog : undefined;
  const remoteError = remote && 'error' in remote ? remote.error : undefined;
  const ownCatalog = targetId === member.id;
  const sourceCatalog = ownCatalog ? {exercises, machines} : remote && 'data' in remote ? remote.data : undefined;
  const catalog = sourceCatalog && targetId ? workoutCsvCatalog(sourceCatalog.exercises, sourceCatalog.machines, targetId) : undefined;
  const rows = csv && catalog ? csv.items.map(item => {
    const matches = workoutCsvMatches(item, catalog);
    const selected = choices[item.line] ? catalog[item.type].find(option => option.id === choices[item.line])
      : matches.length === 1 ? matches[0] : undefined;
    const warmup = selected?.exerciseId === WARMUP_EXERCISE_ID;
    const invalidWarmup = warmup && (item.sets !== 1 || item.weight !== null || !!item.advanced || !warmupMinutes(item.reps));
    return {item, matches, selected, warmup, invalidWarmup};
  }) : [];

  const pickerOptions = catalog && {
    free: catalog.free.map(option => ({id: option.id, name: option.name, muscle: option.detail, description: '', owner_id: null})),
    machine: catalog.machine.map(option => ({id: option.id, name: option.name, muscle: option.detail, description: '', owner_id: null})),
  };
  const canOpen = !offline && !!targetId && !!rows.length && rows.every(row => !!row.selected && !row.invalidWarmup);

  function openEditor() {
    if (!canOpen || !csv || !sourceCatalog || !targetId) return;
    const items = rows.flatMap(({item, selected, warmup}) => selected ? [{
      exerciseId: selected.exerciseId,
      machineId: item.type === 'machine' ? selected.id : null,
      sets: item.sets,
      reps: warmup ? warmupMinutes(item.reps) + ' min' : item.reps,
      weight: item.weight,
      notes: item.notes,
      description: item.description,
      advanced:item.advanced,
    }] : []);
    const sheet = {memberId: targetId, official, title: csv.title, description: csv.description};
    const payload = JSON.stringify({action: 'workout', ...sheet, items});
    if (new TextEncoder().encode(payload).byteLength > workoutCsvFileLimit) {
      setFileErrors(['La scheda supera il limite di 150 kB. Accorcia le note o le descrizioni.']);
      return;
    }
    handingOff.current = true;
    setOpen(false);
    onDraft({...sheet, recipient: official ? recipient : undefined, items: items.map(item => ({
      ...item,
      type: item.machineId ? 'machine' : 'free',
      machineId: item.machineId ?? '',
      sets: String(item.sets),
      weight: item.weight === null ? '' : String(item.weight),
    }))}, sourceCatalog.exercises, trigger.current);
    reset();
  }

  return <section className="panel settings-card" aria-labelledby={id+'-title'}>
    <h2 id={id+'-title'}><FileUp size={19} aria-hidden="true"/>Importa scheda</h2>
    <p>{offline ? 'Connettiti per importare una scheda e abbinarla al catalogo.' : 'Carica il modello CSV o una scheda avanzata Iron House Gym in JSON, fino a 60 esercizi.'}</p>
    <Dialog open={open} onOpenChange={next => {
      setOpen(next);
      if (!next) reset();
    }}>
      <div className="settings-actions">
        <DialogTrigger asChild><button ref={trigger} type="button" className="btn btn-outline" disabled={offline}>Importa scheda</button></DialogTrigger>
        <a className="btn btn-quiet" href={template} download="modello-scheda-iron-house.csv"><Download size={16} aria-hidden="true"/>Scarica modello CSV</a>
      </div>
      <DialogContent className="workout-dialog" onCloseAutoFocus={event => {
        if (handingOff.current) {
          event.preventDefault();
          handingOff.current = false;
        }
      }}>
        <DialogHeader>
          <DialogTitle>Importa scheda</DialogTitle>
          <DialogDescription>Usa il modello CSV in UTF-8 o il file JSON esportato dalla scheda. Verifica gli abbinamenti prima di aprire l’editor.</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => {event.preventDefault(); openEditor();}}>
          {hasStaffCapability(member,'workouts') && <div className="form-grid">
            <label className="field"><span>Tipo di scheda</span><select value={official ? 'official' : 'personal'} onChange={event => {
              setOfficial(event.target.value === 'official');
              changeRecipient();
            }}>
              <option value="personal">Personale</option>
              <option value="official">Ufficiale</option>
            </select></label>
            {open && official && <WorkoutRecipientPicker ownerId={member.id} revision={recipientRevision}
              selected={recipient} memberId={recipient?.id ?? ''} disabled={offline} onChange={changeRecipient}/>}
          </div>}
          <div className="csv-file">
            <input id={id+'-file'} className="peer sr-only" aria-label="File CSV o JSON" aria-describedby={fileName ? id+'-file-name' : undefined}
              type="file" accept=".csv,text/csv,.json,application/json" disabled={offline || reading} onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void readFile(file);
            }}/>
            <label htmlFor={id+'-file'} className="btn btn-outline cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-disabled:opacity-50">Scegli file CSV o JSON</label>
            {fileName && <span id={id+'-file-name'} role="status">{fileName}</span>}
          </div>
          {reading && <p role="status">Lettura del file…</p>}
          {offline && <p className="settings-error" role="alert">Connettiti per continuare l’importazione.</p>}
          {fileErrors.length > 0 && <div className="settings-error" role="alert"><ul className="list-inside list-disc">
            {fileErrors.map(error => <li key={error}>{error}</li>)}
          </ul></div>}
          {csv && <div className="mt-4">
            <h3 className="font-semibold break-words">{csv.title}</h3>
            {csv.description && <p className="settings-help whitespace-pre-wrap break-words">{csv.description}</p>}
            <p className="settings-help">{csv.items.length} {csv.items.length === 1 ? 'riga' : 'righe'} nel file.</p>
            {!targetId && <p role="status">Scegli l’iscritto per abbinare gli esercizi.</p>}
            {targetId && !offline && !sourceCatalog && !remoteError && <p role="status">Caricamento del catalogo…</p>}
            {remoteError && <div className="settings-error" role="alert">
              <p>{remoteError}</p>
              <button type="button" className="btn btn-outline" onClick={() => {
                setRemoteCatalog(undefined);
                setRequestNumber(previous => previous + 1);
              }}>Riprova catalogo</button>
            </div>}
            {pickerOptions && <ol className="grid gap-3" aria-label="Abbinamenti esercizi">
              {rows.map(({item, matches, selected, warmup, invalidWarmup}) => <li key={item.line} className="editor-item !mb-0">
                <p className="font-semibold break-words">Riga {item.line} · {item.name}</p>
                {warmup ? (invalidWarmup
                  ? <p className="settings-error" role="alert">Per il riscaldamento indica 1 nella colonna serie, una durata da 0,1 a 1440 minuti nella colonna ripetizioni e lascia vuoto il carico.</p>
                  : <p className="muted">{warmupMinutes(item.reps).replace('.', ',')} min</p>)
                  : <p className="muted">{item.sets} × {item.reps}{item.weight !== null && ` · ${weightFormat.format(item.weight)} kg`}</p>}
                <WorkoutProgramDetails value={item.advanced}/>
                {matches.length === 1 ? <p className="settings-help !mb-0 break-words">Abbinato a {selected?.name} · {selected?.detail}</p> : <>
                  <p className="settings-help">{matches.length ? 'Più risultati nel catalogo. Scegli una corrispondenza.' : 'Nessuna corrispondenza esatta. Scegli dal catalogo.'}</p>
                  <ExercisePicker value={selected?.id ?? ''} label={`${item.type === 'machine' ? 'macchinario' : 'esercizio'} per la riga ${item.line}`}
                    exercises={pickerOptions[item.type]} onChange={value => setChoices(previous => ({...previous, [item.line]: value}))}/>
                </>}
              </li>)}
            </ol>}
          </div>}
          <div className="dialog-actions">
            <button type="button" className="btn btn-quiet" onClick={() => {setOpen(false); reset();}}>Annulla</button>
            <button type="submit" className="btn btn-primary" disabled={!canOpen}>Apri nell’editor</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
