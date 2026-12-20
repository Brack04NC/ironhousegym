'use client';

import type {ReactNode} from 'react';
import {Checkbox} from '@/components/ui/checkbox';
import type {MemberRosterFilters} from '@/hooks/use-gym-admin-list';
import type {Member} from '@/lib/gym-types';
import {expiryStatus, formatMemberExpiryDate, MEMBER_EXPIRY_SOON_DAYS} from '@/lib/member-expiry';
import styles from './member-roster.module.css';

export const defaultRosterFilters: MemberRosterFilters = {
  subscriptionExpiry: 'all', medicalExpiry: 'all', badge: 'all', appAccess: 'all', role: 'all', status: 'all',
};

const expiryOptions = [
  ['all', 'Tutte le scadenze'], ['expired', 'Scadute'], ['soon', `Entro ${MEMBER_EXPIRY_SOON_DAYS} giorni`],
  ['valid', 'Valide oltre il preavviso'], ['missing', 'Senza data'],
] as const;

const rosterFilters = [
  {key: 'subscriptionExpiry', label: 'Scadenza abbonamento', options: expiryOptions},
  {key: 'medicalExpiry', label: 'Scadenza certificato medico', options: expiryOptions},
  {key: 'badge', label: 'Stato badge', options: [
    ['all', 'Tutti i badge'], ['active', 'Attivi'], ['inactive', 'Disattivati'], ['missing', 'Senza badge'],
  ]},
  {key: 'appAccess', label: 'Blocco WebApp', options: [
    ['all', 'Tutti gli accessi'], ['allowed', 'Senza blocco manuale'], ['blocked', 'Bloccati manualmente'],
  ]},
  {key: 'status', label: 'Stato iscritto', options: [
    ['all', 'Tutti gli stati'], ['active', 'Attivi'], ['suspended', 'Sospesi'],
  ]},
  {key: 'role', label: 'Ruolo iscritto', options: [
    ['all', 'Tutti i ruoli'], ['user', 'Atleti'], ['admin', 'Amministratori'],
  ]},
] as const;

export function RosterFilters({value, onChange}: {value: MemberRosterFilters; onChange: (filters: MemberRosterFilters) => void}) {
  const active = Object.values(value).some(option => option !== 'all');
  return <section aria-label="Filtri iscritti" className={styles.filters}>
    {rosterFilters.map(({key, label, options}) => <label key={key} className="field">
      <span id={`roster-filter-${key}`}>{label}</span>
      <select aria-labelledby={`roster-filter-${key}`} value={value[key]}
        onChange={event => onChange({...value, [key]: event.target.value})}>
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </select>
    </label>)}
    {active && <button type="button" className={`btn btn-outline ${styles.reset}`}
      onClick={() => onChange(defaultRosterFilters)}>Azzera filtri</button>}
  </section>;
}

type Tone = 'missing' | 'expired' | 'soon' | 'valid';
const expiryLabels: Record<Tone, string> = {
  missing: 'Data assente', expired: 'Scaduto', soon: 'In scadenza', valid: 'Valido',
};
function Status({tone, children}: {tone: Tone; children: ReactNode}) {
  return <span className={styles.status} data-tone={tone}>{children}</span>;
}

export function MemberExpiry({expiresOn, startsOn, today}: {expiresOn?: string | null; startsOn?: string | null; today: string}) {
  const status = expiryStatus(expiresOn, today);
  return <span className={styles.detail}>
    {(expiresOn || !startsOn) && <Status tone={status}>{expiresOn === today ? 'Scade oggi' : expiryLabels[status]}</Status>}
    {expiresOn && status !== 'missing' && <time dateTime={expiresOn}>{formatMemberExpiryDate(expiresOn)}</time>}
    {startsOn && <span>Programmato dal <time dateTime={startsOn}>{formatMemberExpiryDate(startsOn)}</time></span>}
  </span>;
}

export function MemberBadge({member}: {member: Member}) {
  if (!member.badge_code) return <Status tone="missing">Senza badge</Status>;
  const active = member.badge_active === 1;
  return <span className={styles.detail}>
    <Status tone={active ? 'valid' : 'missing'}>{active ? 'Attivo' : 'Disattivato'}</Status>
    <span>{member.badge_code}</span>
  </span>;
}

export function MemberWebAccess({member}: {member: Member}) {
  if (member.app_access_blocked) return <span className={styles.detail}>
    <Status tone="expired">WebApp bloccata</Status>
    {member.status === 'suspended' && <Status tone="soon">Sospeso</Status>}
  </span>;
  if (member.status === 'suspended') return <Status tone="soon">Sospeso</Status>;
  return <Status tone="valid">Attivo</Status>;
}

export function MemberRosterFields({draft, self, onChange}: {
  draft: Partial<Member>; self: boolean; onChange: (draft: Partial<Member>) => void;
}) {
  const hasBadge = Boolean(draft.badge_code?.trim());
  return <>
    <fieldset className={styles.fields}>
      <legend>Abbonamento e certificato medico</legend>
      {draft.membership_managed===1&&<p>Usa Abbonamenti per registrare un rinnovo o una rettifica.</p>}
      <div className={styles.fieldGrid}>
        <label className="field">
          <span>Tipo di abbonamento</span>
          <input maxLength={80} readOnly={draft.membership_managed===1} value={draft.subscription_type ?? ''}
            onChange={event => onChange({...draft, subscription_type: event.target.value})}/>
        </label>
        <label className="field">
          <span>Scadenza abbonamento</span>
          <input type="date" min="0001-01-01" max="9999-12-31" readOnly={draft.membership_managed===1} value={draft.subscription_expires_on ?? ''}
            onChange={event => onChange({...draft, subscription_expires_on: event.target.value || null})}/>
        </label>
        <label className="field">
          <span>Scadenza certificato medico</span>
          <input type="date" min="0001-01-01" max="9999-12-31" value={draft.medical_certificate_expires_on ?? ''}
            onChange={event => onChange({...draft, medical_certificate_expires_on: event.target.value || null})}/>
        </label>
      </div>
    </fieldset>
    <fieldset className={styles.fields}>
      <legend>Badge</legend>
      <label className="field">
        <span>Codice badge</span>
        <input maxLength={64} autoComplete="off" spellCheck={false} value={draft.badge_code ?? ''}
          onChange={event => onChange({...draft, badge_code: event.target.value})}/>
      </label>
      <label className="check-field">
        <Checkbox checked={hasBadge && draft.badge_active !== 0} disabled={!hasBadge}
          onCheckedChange={checked => onChange({...draft, badge_active: checked === true ? 1 : 0})}/>
        <span>Badge attivo</span>
      </label>
    </fieldset>
    {!self && <label className="check-field">
      <Checkbox checked={draft.app_access_blocked === 1}
        onCheckedChange={checked => onChange({...draft, app_access_blocked: checked === true ? 1 : 0})}/>
      <span>Blocca accesso alla WebApp<small>Il blocco è manuale e indipendente dalle scadenze.</small></span>
    </label>}
  </>;
}
