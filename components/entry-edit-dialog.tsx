'use client';

import {useState, type FormEvent} from 'react';
import {Save} from 'lucide-react';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {WARMUP_EXERCISE_ID, type Entry} from '@/lib/gym-types';

export function EntryEditDialog({
  entry, description, busy, offline, onClose, restoreFocus, onSave,
}: {
  entry: Entry;
  description: string;
  busy: boolean;
  offline: boolean;
  onClose: () => void;
  restoreFocus: () => void;
  onSave: (fields: Record<string, unknown>) => Promise<unknown>;
}) {
  const [error, setError] = useState('');
  const cardio = entry.kind === 'cardio';
  const warmup = entry.exercise_id === WARMUP_EXERCISE_ID;
  const durationMinutes = entry.duration == null ? '' : String(entry.duration / 60);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || offline) return;
    const form = new FormData(event.currentTarget);
    const number = (name: string) => Number(form.get(name));
    const optional = (name: string) => form.get(name) === '' ? null : number(name);
    const note = String(form.get('note') ?? '');
    const data = cardio ? {
      kind: 'cardio',
      expected: {duration: entry.duration ?? null, distance: entry.distance ?? null, speed: entry.speed ?? null, note: entry.note},
      changes: {
        duration: number('duration') === Number(durationMinutes) ? entry.duration : number('duration') * 60,
        distance: warmup ? null : optional('distance'),
        speed: warmup ? null : optional('speed'),
        note,
      },
    } : {
      kind: 'weight',
      expected: {weight: entry.weight, reps: entry.reps, sets: entry.sets, note: entry.note},
      changes: {weight: number('weight'), reps: number('reps'), sets: number('sets'), note},
    };
    setError('');
    try {
      await onSave({id: entry.id, ...data});
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile salvare la modifica.');
    }
  }

  return <Dialog open onOpenChange={open => {if (!open && !busy) onClose();}}>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
    }}>
      <DialogHeader>
        <DialogTitle>Modifica registrazione</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit}>
        <fieldset className="form-grid min-w-0" disabled={busy}>
          {cardio ? <>
            <label className="field"><span>{warmup ? 'Durata (minuti)' : 'Durata (min)'}</span>
              <input name="duration" type="number" inputMode="decimal" min={warmup ? 0.1 : 0} max={1440} step="any" required defaultValue={durationMinutes}/>
            </label>
            {!warmup && <><label className="field"><span>Distanza (km)</span>
              <input name="distance" type="number" inputMode="decimal" min={0} max={1000} step="any" defaultValue={entry.distance ?? ''}/>
            </label>
            <label className="field"><span>Velocità (km/h)</span>
              <input name="speed" type="number" inputMode="decimal" min={0} max={200} step="any" defaultValue={entry.speed ?? ''}/>
            </label></>}
          </> : <>
            <label className="field"><span>Carico (kg)</span>
              <input name="weight" type="number" inputMode="decimal" min={0} max={2000} step="any" required defaultValue={entry.weight}/>
            </label>
            <label className="field"><span>Ripetizioni</span>
              <input name="reps" type="number" inputMode="numeric" min={1} max={1000} required defaultValue={entry.reps}/>
            </label>
            {entry.series_number == null && <label className="field"><span>Serie</span>
              <input name="sets" type="number" inputMode="numeric" min={1} max={100} required defaultValue={entry.sets}/>
            </label>}
            {entry.series_number != null && <input name="sets" type="hidden" value={entry.sets}/>}
          </>}
        </fieldset>
        <label className="field"><span>Note</span>
          <textarea name="note" rows={3} maxLength={3000} disabled={busy} defaultValue={entry.note}/>
        </label>
        {offline && <p className="settings-help" role="status">Torna online per modificare una registrazione.</p>}
        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
          <button className="btn btn-primary" disabled={busy || offline}>
            <Save size={16} aria-hidden="true"/>{busy ? 'Salvataggio…' : 'Salva modifica'}
          </button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
