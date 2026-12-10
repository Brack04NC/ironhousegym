'use client';

import {useCallback, useEffect, useId, useRef, useState, type FormEvent, type PointerEvent} from 'react';
import {ShieldAlert} from 'lucide-react';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {MemberAccessConfirmation} from '@/components/password-access';

const holdMs = 3000;
const activationKeys = [' ', 'Enter'];

type Props = {
  disabled: boolean;
  provider?: 'google' | 'password' | 'chatgpt';
  onConfirm: (password: string, expectedCount: number) => Promise<number>;
};

function isWithinButton(event: PointerEvent<HTMLButtonElement>) {
  const {left, top, right, bottom} = event.currentTarget.getBoundingClientRect();
  return event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom;
}

export function BulkExpiryBlock({disabled, provider, onConfirm}: Props) {
  const helpId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const press = useRef<{key: number | string; startedAt: number} | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef(false);
  const [hold, setHold] = useState<'idle' | 'holding' | 'ready'>('idle');
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [count, setCount] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState<number>();

  const cancelHold = useCallback(() => {
    window.clearTimeout(timer.current);
    press.current = null;
    setHold('idle');
  }, []);

  useEffect(() => {
    window.addEventListener('blur', cancelHold);
    return () => {
      window.removeEventListener('blur', cancelHold);
      window.clearTimeout(timer.current);
    };
  }, [cancelHold]);

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    void fetch('/api/gym?expiredBlock=1', {cache: 'no-store', signal: request.signal}).then(async response => {
      if (!response.ok) throw new Error();
      const {count} = await response.json() as {count?: number};
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error();
      if (!request.signal.aborted) setCount(count);
    }).catch(() => {
      if (!request.signal.aborted) setError('Impossibile verificare il numero di atleti. Riprova.');
    });
    return () => request.abort();
  }, [open, revision]);

  function startHold(key: number | string) {
    if (disabled || open || press.current) return;
    press.current = {key, startedAt: performance.now()};
    setHold('holding');
    timer.current = window.setTimeout(() => setHold('ready'), holdMs);
  }

  function finishHold(key: number | string) {
    const current = press.current;
    if (current?.key !== key) return;
    cancelHold();
    if (disabled || performance.now() - current.startedAt < holdMs) return;
    setCompleted(undefined);
    setCount(undefined);
    setError('');
    setOpen(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || saving.current || !count) return;
    const password = String(new FormData(event.currentTarget).get('member-access-password') ?? '');
    saving.current = true;
    setPending(true);
    setError('');
    try {
      setCompleted(await onConfirm(password, count));
      setOpen(false);
    } catch (reason) {
      setCount(undefined);
      setError(reason instanceof Error ? reason.message : 'Impossibile completare il blocco.');
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <section aria-label="Blocco per scadenze passate" className="mt-4 rounded-lg border border-amber-400/35 bg-amber-950/25 p-4">
    <h2 className="flex items-center gap-2 font-semibold text-amber-100">
      <ShieldAlert size={18} aria-hidden="true"/> Blocco per scadenze passate
    </h2>
    <p id={helpId} className="mb-3 mt-2 text-sm text-amber-100">
      Usalo solo se intendi bloccare la WebApp a tutti gli atleti con abbonamento o certificato medico scaduto.
      L’operazione vale per l’intero elenco, anche con filtri attivi. Potrai riattivare l’accesso dall’anagrafica di ogni atleta.
      Tieni premuto per 3 secondi per vedere il riepilogo.
    </p>
    <button ref={button} type="button" className="btn btn-outline relative isolate max-w-full touch-none overflow-hidden whitespace-normal! select-none"
      aria-label="Tieni premuto per bloccare gli atleti con scadenze passate" aria-describedby={helpId}
      disabled={disabled || pending}
      onPointerDown={event=>{if(event.isPrimary&&event.button===0)startHold(event.pointerId);}}
      onPointerUp={event=>{if(isWithinButton(event))finishHold(event.pointerId);else cancelHold();}}
      onPointerMove={event=>{if(press.current?.key===event.pointerId&&!isWithinButton(event))cancelHold();}}
      onPointerLeave={cancelHold} onPointerCancel={cancelHold} onBlur={cancelHold}
      onContextMenu={event=>event.preventDefault()}
      onKeyDown={event=>{
        if(event.key==='Escape'){cancelHold();return;}
        if(!activationKeys.includes(event.key))return;
        event.preventDefault();
        if(!event.repeat)startHold(event.key);
      }}
      onKeyUp={event=>{
        if(!activationKeys.includes(event.key))return;
        event.preventDefault();
        finishHold(event.key);
      }}>
      <span aria-hidden="true" className={`pointer-events-none absolute inset-0 -z-10 origin-left bg-amber-500/25 motion-reduce:hidden
        ${hold==='idle'?'scale-x-0':'scale-x-100 transition-transform duration-[3000ms] ease-linear'}`}/>
      {hold==='ready'?'Rilascia per vedere il riepilogo':'Tieni premuto per bloccare gli atleti con scadenze passate'}
    </button>
    <span role="status" className="sr-only">{hold==='ready'?'Rilascia per vedere il riepilogo.':''}</span>
    {completed!==undefined&&<p role="status" className="mt-3 text-sm">
      {completed===1?'Accesso bloccato per 1 atleta.':`Accesso bloccato per ${completed} atleti.`}
    </p>}
    <Dialog open={open} onOpenChange={value=>{if(!saving.current)setOpen(value);}}>
      <DialogContent showCloseButton={false} onCloseAutoFocus={event=>{event.preventDefault();button.current?.focus();}}>
        <DialogHeader>
          <DialogTitle>Bloccare gli atleti con scadenze passate?</DialogTitle>
          <DialogDescription>Il blocco riguarda tutti gli atleti con almeno una scadenza passata. Vale anche per gli atleti fuori dai filtri attuali.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <p role="status">
            {count===0?'Nessun atleta da bloccare.':count===1?'Verrà bloccato 1 atleta.':count!==undefined?`Verranno bloccati ${count} atleti.`
              :error?'Conteggio da verificare.':'Verifica del numero di atleti…'}
          </p>
          {error&&<p className="text-sm text-red-200" role="alert">{error}</p>}
          {count!==undefined&&count>0&&<MemberAccessConfirmation provider={provider}/>}
          <DialogFooter>
            <button type="button" className="btn btn-outline" disabled={pending} onClick={()=>setOpen(false)}>Annulla</button>
            {error&&<button type="button" className="btn btn-outline" onClick={()=>{setError('');setRevision(value=>value+1);}}>Aggiorna conteggio</button>}
            <button type="submit" className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              disabled={disabled||pending||!count}>{pending?'Blocco in corso…':'Blocca gli atleti'}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
