'use client';

import {useEffect, useEffectEvent, useRef, useState} from 'react';
import {RefreshCw, UserPlus} from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export type InviteRequest = {
  id: string;
  name: string;
  email: string;
  sharedTitle: string;
  sharedBy: string;
  createdAt: string;
};

type RequestList = {pendingCount: number; requests: InviteRequest[]; next?: {date: string; id: string}};
type Props = {onAdd: (request: InviteRequest) => void; onCountChange: (count: number) => void};
const endpoint = '/api/admin/invite-requests';
const dateInRome = new Intl.DateTimeFormat('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'medium', timeStyle: 'short'});

export function InviteRequests({onAdd, onCountChange}: Props) {
  const [list, setList] = useState<RequestList>();
  const [query, setQuery] = useState<{after?: RequestList['next']}>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<InviteRequest>();
  const [dismissing, setDismissing] = useState(false);
  const [dismissError, setDismissError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController>(undefined);
  const reportCount = useEffectEvent(onCountChange);

  function refresh() {
    setLoading(true);
    setError('');
    setQuery({});
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const after = query.after;
        const url = after ? endpoint + '?' + new URLSearchParams({beforeDate:after.date,beforeId:after.id}) : endpoint;
        const response = await fetch(url, {cache: 'no-store', signal: controller.signal});
        if (!response.ok) throw new Error();
        const data = await response.json() as RequestList;
        if (controller.signal.aborted) return;
        setList(current => after && current ? {...data,requests:[
          ...current.requests,
          ...data.requests.filter(request => !current.requests.some(row => row.id === request.id)),
        ]} : data);
        reportCount(data.pendingCount);
      } catch {
        if (controller.signal.aborted) return;
        setError('Impossibile caricare le richieste di invito. Riprova ad aggiornare l’elenco.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [query]);

  useEffect(() => () => pending.current?.abort(), []);

  async function dismiss() {
    if (!selected || !list || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setDismissing(true);
    setDismissError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, signal: controller.signal,
        body: JSON.stringify({action: 'dismiss', id: selected.id}),
      });
      if (!response.ok) throw new Error();
      if (controller.signal.aborted) return;
      const pendingCount = Math.max(0, list.pendingCount - 1);
      setList({pendingCount, requests: list.requests.filter(request => request.id !== selected.id)});
      onCountChange(pendingCount);
      setSelected(undefined);
      refresh();
    } catch {
      if (!controller.signal.aborted) setDismissError('Impossibile ignorare la richiesta. Riprova.');
    } finally {
      pending.current = undefined;
      if (!controller.signal.aborted) setDismissing(false);
    }
  }

  return <section aria-labelledby="invite-requests-heading">
    <div className="section-heading flex-wrap">
      <h2 id="invite-requests-heading" ref={heading} tabIndex={-1}>Richieste di invito</h2>
      <button type="button" className="btn btn-outline" onClick={refresh} disabled={loading || dismissing}>
        <RefreshCw size={16} aria-hidden="true"/>Aggiorna
      </button>
    </div>
    {loading && <p role="status">Aggiornamento delle richieste…</p>}
    {error && <p className="settings-error" role="alert">{error}</p>}
    {list && <>
      <p className="mb-3 text-sm text-muted-foreground" role="status">{list.pendingCount === 0
        ? 'Nessuna richiesta di invito in attesa.'
        : list.requests.length < list.pendingCount
          ? `${list.requests.length} di ${list.pendingCount} richieste in attesa.`
          : list.pendingCount === 1 ? '1 richiesta in attesa.' : `${list.pendingCount} richieste in attesa.`}</p>
      <ul className="grid gap-3">
        {list.requests.map(request => <li key={request.id} className="panel settings-card">
          <h3 id={'invite-name-' + request.id} className="font-semibold wrap-anywhere">{request.name}</h3>
          <p>{request.email}</p>
          <p className="mt-2 text-sm">Scheda «{request.sharedTitle}» condivisa da {request.sharedBy}</p>
          <p className="text-sm">Richiesta del <time dateTime={request.createdAt}>{dateInRome.format(new Date(request.createdAt))}</time></p>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" aria-describedby={'invite-name-' + request.id}
              disabled={loading} onClick={() => onAdd(request)}><UserPlus size={16} aria-hidden="true"/>Aggiungi iscritto</button>
            <button type="button" className="btn btn-quiet" aria-describedby={'invite-name-' + request.id} disabled={loading}
              onClick={event => {trigger.current = event.currentTarget; setDismissError(''); setSelected(request);}}>Ignora richiesta</button>
          </div>
        </li>)}
      </ul>
      {list.next && <button className="btn btn-outline mt-3" type="button" disabled={loading || dismissing} onClick={()=>{
        setLoading(true);
        setError('');
        setQuery({after:list.next});
      }}>Mostra altre richieste</button>}
    </>}
    <AlertDialog open={!!selected} onOpenChange={open => {if (!open && !dismissing) setSelected(undefined);}}>
      <AlertDialogContent onCloseAutoFocus={event => {
        event.preventDefault();
        (trigger.current?.isConnected ? trigger.current : heading.current)?.focus();
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Ignorare la richiesta di {selected?.name}?</AlertDialogTitle>
          <AlertDialogDescription>La richiesta di {selected?.email} verrà rimossa dall’elenco in attesa.</AlertDialogDescription>
        </AlertDialogHeader>
        {dismissError && <p className="settings-error" role="alert">{dismissError}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={dismissing}>Annulla</AlertDialogCancel>
          <AlertDialogAction disabled={dismissing} onClick={event => {event.preventDefault(); void dismiss();}}>
            {dismissing ? 'Salvataggio…' : 'Conferma e ignora'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
