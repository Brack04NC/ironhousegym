'use client';

import {useEffect, useId, useRef, useState} from 'react';
import {Avatar, AvatarFallback, AvatarImage} from '@/components/ui/avatar';

const endpoint = '/api/profile/photo';
const maxUploadBytes = 96 * 1024;
const maxFileBytes = 16 * 1024 * 1024;
type PreparedPhoto = {jpeg: Blob; preview: string};
type Phase = 'loading' | 'idle' | 'preparing' | 'saving' | 'removing';

function previewUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Impossibile leggere la foto.'));
    reader.readAsDataURL(blob);
  });
}

async function preparePhoto(file: File): Promise<PreparedPhoto> {
  if (file.size > maxFileBytes) throw new Error('Scegli una foto fino a 16 MB.');
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = String.fromCharCode(...header);
  const jpegFile = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const pngFile = signature.startsWith('\x89PNG\r\n\x1a\n');
  const webpFile = signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP';
  if (!jpegFile && !pngFile && !webpFile) {
    throw new Error('Scegli una foto JPG, PNG o WebP.');
  }
  if (typeof createImageBitmap !== 'function') throw new Error('Aggiorna il browser per caricare la foto.');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Impossibile aprire questa immagine. Scegli un’altra foto.');
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', {alpha: false});
    if (!context) throw new Error('Questo browser non riesce a preparare la foto.');
    const side = Math.min(bitmap.width, bitmap.height);
    const left = (bitmap.width - side) / 2;
    const top = (bitmap.height - side) / 2;
    // Render fresh pixels so only the previewed crop is uploaded, without the original metadata.
    for (const [edge, quality] of [[384, 0.86], [384, 0.68], [256, 0.68], [160, 0.65]]) {
      const size = Math.min(edge, side);
      canvas.width = canvas.height = size;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size, size);
      context.drawImage(bitmap, left, top, side, side, 0, 0, size, size);
      const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (jpeg?.type === 'image/jpeg' && jpeg.size <= maxUploadBytes) {
        return {jpeg, preview: await previewUrl(jpeg)};
      }
    }
    throw new Error('Impossibile ridimensionare la foto. Scegli un’altra immagine.');
  } finally {
    bitmap.close();
  }
}

async function responseError(response: Response, fallback: string) {
  const result: unknown = await response.json().catch(() => null);
  const message = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
    ? result.error : fallback;
  return new Error(message);
}

type Props = {name: string; onPhotoChange?: (hasPhoto: boolean) => void};

export function ProfilePhotoSettings({name, onPhotoChange}: Props) {
  const id = useId();
  const controller = useRef<AbortController | null>(null);
  const [photo, setPhoto] = useState('');
  const [pending, setPending] = useState<PreparedPhoto | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    async function load() {
      const response = await fetch(endpoint, {cache: 'no-store', signal: request.signal});
      if (response.status === 404) return;
      if (!response.ok) throw await responseError(response, 'Impossibile caricare la foto.');
      const current = await previewUrl(await response.blob());
      if (!request.signal.aborted) setPhoto(current);
    }
    void load().catch(reason => {
      if (!request.signal.aborted) {
        setError(reason instanceof TypeError ? 'Impossibile caricare la foto. Controlla la connessione.' : reason.message);
        setLoadFailed(true);
      }
    }).finally(() => {
      if (!request.signal.aborted) setPhase('idle');
    });
    return () => request.abort();
  }, [attempt]);

  async function choose(file: File) {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted) return;
    setPhase('preparing');
    setError('');
    setNotice('');
    try {
      const next = await preparePhoto(file);
      if (!signal.aborted) {
        setPending(next);
        setNotice('Anteprima pronta. Premi Salva foto per usarla nel profilo.');
      }
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Impossibile preparare la foto.');
    } finally {
      if (!signal.aborted) setPhase('idle');
    }
  }

  async function save(next: PreparedPhoto | null) {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted) return;
    setPhase(next ? 'saving' : 'removing');
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: next ? 'PUT' : 'DELETE',
        headers: next ? {'Content-Type': 'image/jpeg'} : undefined,
        body: next?.jpeg, signal, cache: 'no-store',
      });
      if (!response.ok) throw await responseError(response, 'Impossibile aggiornare la foto.');
      if (signal.aborted) return;
      setPhoto(next?.preview || '');
      setPending(null);
      setNotice(next ? 'Foto del profilo salvata.' : 'Foto rimossa. Il profilo mostra le tue iniziali.');
      onPhotoChange?.(!!next);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof TypeError ? 'Controlla la connessione e riprova.' : (reason as Error).message);
    } finally {
      if (!signal.aborted) setPhase('idle');
    }
  }

  const busy = phase !== 'idle';
  const display = pending?.preview || photo;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0)).join('').toLocaleUpperCase('it');
  const activity = {loading: 'Caricamento della foto…', preparing: 'Preparazione della foto…', saving: 'Salvataggio…', removing: 'Rimozione…', idle: notice}[phase];

  return <section className="panel settings-card" aria-labelledby={id+'-title'}>
    <h2 id={id+'-title'}>Foto del profilo</h2>
    <div className="mt-4 flex flex-wrap items-center gap-4">
      <Avatar className="size-20" role="img" aria-label={pending ? 'Anteprima della nuova foto' : display ? 'Foto del profilo' : 'Iniziali del profilo'}>
        {display && <AvatarImage src={display} alt=""/>}
        <AvatarFallback className="text-xl">{initials}</AvatarFallback>
      </Avatar>
      <div>
        <input id={id+'-file'} className="peer sr-only" type="file" accept="image/jpeg,image/png,image/webp"
          disabled={busy || loadFailed} aria-describedby={id+'-help'}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void choose(file);
          }}/>
        <label htmlFor={id+'-file'} className="btn btn-outline cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-disabled:opacity-50">Scegli foto</label>
      </div>
    </div>
    <p id={id+'-help'} className="settings-help mt-3">JPG, PNG o WebP fino a 16 MB. La foto viene ritagliata al centro.</p>
    {pending && <div className="dialog-actions">
      <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => {setPending(null); setNotice(''); setError('');}}>Annulla</button>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save(pending)}>Salva foto</button>
    </div>}
    {!pending && photo && <button type="button" className="btn btn-quiet mt-3" disabled={busy} onClick={() => void save(null)}>Rimuovi foto</button>}
    {error && <p className="auth-error mt-3" role="alert">{error}</p>}
    {loadFailed && <button type="button" className="btn btn-outline mt-3" onClick={() => {
      setPhase('loading'); setError(''); setLoadFailed(false); setAttempt(value => value + 1);
    }}>Riprova</button>}
    <p className="settings-help" role="status">{activity}</p>
  </section>;
}
