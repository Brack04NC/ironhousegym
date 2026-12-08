'use client';

import {useEffect, useState} from 'react';
import {useGymAdminList} from '@/hooks/use-gym-admin-list';
import type {WorkoutRecipient} from '@/lib/gym-types';

type Props = {
  ownerId: string;
  revision: number;
  selected?: WorkoutRecipient;
  memberId: string;
  disabled?: boolean;
  onChange: (recipient?: WorkoutRecipient) => void;
};

export function WorkoutRecipientPicker({ownerId, revision, selected, memberId, disabled, onChange}: Props) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const {page, pending, failed, loadMore, retry} = useGymAdminList<WorkoutRecipient>(
    disabled ? '' : ownerId, revision, 'recipients', search,
  );
  const items = page?.items ?? [];
  const pinned = selected && !items.some(option => option.id === selected.id) ? selected : undefined;
  const searching = query.trim() !== search;

  return <div className="grid gap-2">
    {!disabled && <label className="field">
      <span>Cerca destinatario</span>
      <input type="search" value={query} maxLength={300} placeholder="Nome o email"
        onChange={event => setQuery(event.target.value)} />
    </label>}
    <label className="field">
      <span>Assegna a</span>
      <select value={memberId} required disabled={disabled || searching} onChange={event => {
        onChange(items.find(option => option.id === event.target.value) ?? (event.target.value === pinned?.id ? pinned : undefined));
      }}>
        <option value="">Scegli un iscritto</option>
        {memberId && !pinned && !items.some(option => option.id === memberId) && <option value={memberId}>Iscritto selezionato</option>}
        {pinned && <option value={pinned.id}>{pinned.name} ({pinned.email})</option>}
        {items.map(option => <option key={option.id} value={option.id}>{option.name} ({option.email})</option>)}
      </select>
    </label>
    {!disabled && (searching || pending) && <small role="status">Caricamento iscritti…</small>}
    {!disabled && !searching && failed && <button type="button" className="text-button" onClick={retry}>Riprova a caricare gli iscritti</button>}
    {!disabled && !searching && !pending && !failed && page?.items.length === 0 && <small role="status">Nessun iscritto trovato.</small>}
    {!disabled && !searching && !failed && !!page?.next && <button type="button" className="text-button" disabled={pending}
      onClick={loadMore}>Altri iscritti</button>}
  </div>;
}
