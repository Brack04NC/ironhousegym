'use client';

import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { machineStatusLabels, resolveMachineAlternative, type MachineIntervention } from '@/lib/machine-availability';
import { formatMemberExpiryDate, romeDate } from '@/lib/member-expiry';
import type { Exercise, Machine, MachineStatus } from '@/lib/gym-types';
import styles from './machine-availability.module.css';

type Props = {
  machine: Machine;
  machines: Machine[];
  exercises: Exercise[];
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => Promise<unknown>;
};

function alternativeKey(machineId?: string|null, exerciseId?: string|null) {
  return machineId ? 'machine:' + machineId : exerciseId ? 'exercise:' + exerciseId : '';
}

export function MachineAvailabilityDialog({machine,machines,exercises,onClose,onSave}: Props) {
  const [status,setStatus]=useState<MachineStatus>(machine.status);
  const [startedOn,setStartedOn]=useState(machine.maintenance_started_on??romeDate());
  const [expectedOn,setExpectedOn]=useState(machine.maintenance_expected_on??'');
  const [alternative,setAlternative]=useState(alternativeKey(machine.alternative_machine_id,machine.alternative_exercise_id));
  const [reason,setReason]=useState('');
  const [notes,setNotes]=useState('');
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState('');
  const [history,setHistory]=useState<MachineIntervention[]>();
  const [historyFailed,setHistoryFailed]=useState(false);

  useEffect(()=>{
    const request=new AbortController();
    const query=new URLSearchParams({machineHistory:machine.id});
    void fetch('/api/gym?'+query,{cache:'no-store',signal:request.signal}).then(response=>{
      if(!response.ok)throw new Error('Dati non disponibili.');
      return response.json() as Promise<{interventions:MachineIntervention[]}>;
    }).then(data=>{
      if(!request.signal.aborted)setHistory(data.interventions);
    }).catch(()=>{
      if(!request.signal.aborted)setHistoryFailed(true);
    });
    return ()=>request.abort();
  },[machine.id]);

  const alternatives=[
    ...exercises.filter(exercise=>exercise.equipment!=='machine').map(exercise=>
      resolveMachineAlternative(machine,exercise.id,null,machines,exercises)),
    ...machines.map(candidate=>resolveMachineAlternative(machine,candidate.exercise_id,candidate.id,machines,exercises)),
  ].flatMap(candidate=>candidate?[candidate]:[]).sort((a,b)=>a.name.localeCompare(b.name,'it'));
  const selected=alternatives.find(option=>alternativeKey(option.machine?.id,option.exerciseId)===alternative);

  async function save() {
    setBusy(true);
    setFailed('');
    try {
      await onSave({
        action:'machine-lifecycle',id:machine.id,expectedRevision:machine.availability_revision??0,status,
        startedOn:status==='available'?null:startedOn||null,
        expectedOn:status==='available'||status==='retired'?null:expectedOn||null,
        alternativeExerciseId:status==='available'?null:selected?.exerciseId??null,
        alternativeMachineId:status==='available'?null:selected?.machine?.id??null,
        reason,notes,
      });
      onClose();
    } catch (error) {
      setFailed(error instanceof Error?error.message:'Aggiornamento non riuscito. Riprova.');
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}>
    <DialogContent className="workout-dialog machine-dialog">
      <DialogHeader>
        <DialogTitle>Disponibilità · {machine.name}</DialogTitle>
        <DialogDescription>Registra un intervento o indica un’alternativa per le schede degli atleti.</DialogDescription>
      </DialogHeader>
      <form onSubmit={event=>{event.preventDefault();void save();}}>
        <div className="form-grid">
          <label className="field"><span>Stato</span>
            <select value={status} onChange={event=>setStatus(event.target.value as MachineStatus)} disabled={busy}>
              {Object.entries(machineStatusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {status!=='available'&&<>
            <label className="field"><span>Inizio indisponibilità</span>
              <input type="date" value={startedOn} onChange={event=>setStartedOn(event.target.value)} disabled={busy}/>
            </label>
            {status!=='retired'&&<label className="field"><span>Ripristino previsto</span>
              <input type="date" min={startedOn||undefined} value={expectedOn} onChange={event=>setExpectedOn(event.target.value)} disabled={busy}/>
            </label>}
            <label className="field"><span>Esercizio alternativo</span>
              <select value={selected?alternative:''} onChange={event=>setAlternative(event.target.value)} disabled={busy}>
                <option value="">Nessuna alternativa</option>
                {alternatives.map(option=>{
                  const key=alternativeKey(option.machine?.id,option.exerciseId);
                  return <option key={key} value={key}>{option.name}{option.machine?' · Macchinario':''}</option>;
                })}
              </select>
            </label>
          </>}
          <label className="field"><span>Motivo</span>
            <input maxLength={160} value={reason} onChange={event=>setReason(event.target.value)} disabled={busy}/>
          </label>
          <label className="field"><span>Note interne</span>
            <textarea maxLength={3000} rows={2} value={notes} onChange={event=>setNotes(event.target.value)} disabled={busy}/>
          </label>
        </div>
        {status==='retired'&&<p className="settings-help">La dismissione conserva schede, registrazioni e settaggi personali. Il macchinario esce dalle nuove selezioni.</p>}
        {failed&&<p className="settings-error" role="alert">{failed}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
          <button type="submit" className="btn btn-primary" disabled={busy}><Save size={17}/>Salva disponibilità</button>
        </div>
      </form>
      <section className={styles.interventions} aria-label="Registro interventi">
        <h3>Registro interventi</h3>
        {historyFailed?<p role="status">Registro momentaneamente non disponibile.</p>
        :!history?<p role="status">Caricamento interventi…</p>
        :!history.length?<p>Nessun intervento registrato.</p>
        :<ul>{history.map(row=><li key={row.id}>
          <strong>{machineStatusLabels[row.status]}</strong>
          <span>{new Date(row.recorded_at).toLocaleString('it-IT',{timeZone:'Europe/Rome',dateStyle:'short',timeStyle:'short'})}{row.actor_name?' · '+row.actor_name:''}</span>
          {row.started_on&&<span>Inizio {formatMemberExpiryDate(row.started_on)}</span>}
          {row.expected_on&&<span>Ripristino previsto {formatMemberExpiryDate(row.expected_on)}</span>}
          {row.alternative_name&&<span>Alternativa · {row.alternative_name}</span>}
          {row.reason&&<p>{row.reason}</p>}
          {row.notes&&<p>{row.notes}</p>}
        </li>)}</ul>}
      </section>
    </DialogContent>
  </Dialog>;
}
