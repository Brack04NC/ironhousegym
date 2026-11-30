'use client';

import {useEffect, useState} from 'react';
import type {AdminAdoptionSummary} from '@/lib/admin-adoption';

const percentage = new Intl.NumberFormat('it-IT', {style: 'percent', maximumFractionDigits: 0});
const metrics: {key: keyof AdminAdoptionSummary; label: string; detail: string}[] = [
  {key: 'invitations', label: 'Inviti attivati', detail: 'Iscritti che hanno usato un link per impostare la password entro la scadenza.'},
  {key: 'firstWorkout', label: 'Prima registrazione', detail: 'Entro 7 giorni dalla creazione del profilo.'},
  {key: 'repeatWorkouts', label: 'Allenamenti ripetuti', detail: 'Almeno 2 date di allenamento distinte, registrate entro 30 giorni dalla creazione del profilo.'},
];

export function AdminAdoption() {
  const [summary, setSummary] = useState<AdminAdoptionSummary | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/admin/adoption', {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error('Indicatori non disponibili');
        const data = await response.json() as AdminAdoptionSummary;
        if (!controller.signal.aborted) setSummary(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);

  return <section aria-labelledby="admin-adoption-title">
    <div className="section-heading"><h2 id="admin-adoption-title">Avvio degli iscritti</h2></div>
    {!summary && !error && <p className="text-sm text-muted-foreground" role="status">Caricamento degli indicatori…</p>}
    {error && <p className="text-sm text-muted-foreground" role="alert">Indicatori temporaneamente non disponibili.</p>}
    {summary && <>
      <p className="mb-3 text-sm text-muted-foreground">Per ciascun indicatore, sono inclusi gli iscritti di un periodo di 30 giorni per cui è conclusa la finestra di osservazione.</p>
      <dl className="grid gap-3 sm:grid-cols-3">
        {metrics.map(({key, label, detail}) => {
          const {count, total} = summary[key];
          return <div key={key} className="stat-card">
            <dt className="font-semibold">{label}</dt>
            <dd className="mt-2">
              {total > 0
                ? <><strong className="text-2xl tabular-nums">{percentage.format(count / total)}</strong> <span className="text-sm text-muted-foreground">· {count} su {total}</span></>
                : <span className="text-sm text-muted-foreground">Nessun dato nel periodo</span>}
              <p>{detail}</p>
            </dd>
          </div>;
        })}
      </dl>
    </>}
  </section>;
}
