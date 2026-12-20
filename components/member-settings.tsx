'use client';

import {useState,type ReactNode} from 'react';
import Image from 'next/image';
import {BadgeCheck, Globe, ImageIcon, Info, LockKeyhole, Mail, Phone} from 'lucide-react';
import type {Member} from '@/lib/gym-types';
import {GoogleLogin} from '@/components/google-login';
import {ReminderSettings} from '@/components/reminder-settings';
import {ProfilePhotoSettings} from '@/components/profile-photo-settings';
import {FeedbackSettings} from '@/components/feedback-settings';
import {formatMemberExpiryDate, isMemberExpiryDate} from '@/lib/member-expiry';
import {hasStaffCapability} from '@/lib/staff-roles';
import {MembershipHistory} from '@/components/gym-management';

const doubleNEmail = 'info@doublen.it';

type Props = {
  member: Member;
  offline: boolean;
  provider?: 'chatgpt'|'google'|'password';
  googleClientId?: string;
  onOpenPassword: () => void;
  onPhotoChange: (hasPhoto: boolean) => void;
  workoutImport: ReactNode;
  calendarSettings?: ReactNode;
  localCopy: ReactNode;
};

export function MemberSettings({member,offline,provider,googleClientId,onOpenPassword,onPhotoChange,workoutImport,calendarSettings,localCopy}: Props) {
  return <div className="settings-grid">
    <section className="panel settings-card" aria-labelledby="access-settings">
      <h2 id="access-settings"><LockKeyhole size={19} aria-hidden="true"/>Accesso e password</h2>
      {offline ? <p>Connettiti per cambiare il nome utente o la password.</p> : <>
        <p>{member.email}</p>
        <div className="settings-actions">
          <button type="button" className="btn btn-outline" onClick={onOpenPassword}>Gestisci accesso e password</button>
        </div>
        {googleClientId && provider!=='google' && <GoogleLogin clientId={googleClientId} compact/>}
      </>}
    </section>
    {offline ? <section className="panel settings-card" aria-labelledby="photo-settings">
      <h2 id="photo-settings"><ImageIcon size={19} aria-hidden="true"/>Foto del profilo</h2>
      <p>Connettiti per visualizzare o cambiare la foto.</p>
    </section> : <ProfilePhotoSettings key={member.id} name={member.name} onPhotoChange={onPhotoChange}/>}
    <section className="panel settings-card" aria-labelledby="membership-settings">
      <h2 id="membership-settings"><BadgeCheck size={19} aria-hidden="true"/>Abbonamento</h2>
      <dl className="grid gap-3">
        {!offline && <div><dt>Tipo di abbonamento</dt><dd>{member.subscription_type || 'Non indicato'}</dd></div>}
        <div><dt>Scadenza abbonamento</dt><dd>
          {offline&&!member.subscription_expires_on?'Disponibile online':<ExpiryDate value={member.subscription_expires_on}/>}
        </dd></div>
        {!offline && member.subscription_starts_on && <div><dt>Prossima decorrenza</dt><dd><ExpiryDate value={member.subscription_starts_on}/></dd></div>}
        {!offline && <div><dt>Scadenza certificato medico</dt><dd><ExpiryDate value={member.medical_certificate_expires_on}/></dd></div>}
      </dl>
      {!offline&&<OwnMembershipHistory member={member}/>}
    </section>
    <ReminderSettings key={member.id} offline={offline} isAdmin={hasStaffCapability(member,'members')}/>
    {calendarSettings}
    {workoutImport}
    {localCopy}
    <FeedbackSettings email="supporto@doublen.it"/>
    <AboutSettings/>
  </div>;
}

function ExpiryDate({value}: {value?: string | null}) {
  return value && isMemberExpiryDate(value) ? <time dateTime={value}>{formatMemberExpiryDate(value)}</time> : 'Non indicata';
}
function OwnMembershipHistory({member}:{member:Member}) {
 const [open,setOpen]=useState(false);
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>Storico abbonamenti</summary>
  {open&&<MembershipHistory key={member.id} member={member}/>}
 </details>;
}

function AboutSettings() {
  return <section className="panel settings-card" aria-labelledby="about-settings">
    <h2 id="about-settings"><Info size={19} aria-hidden="true"/>About</h2>
    <h3 className="font-semibold">Iron House Gym Osimo</h3>
    <div className="settings-actions">
      <a className="btn btn-outline" href="https://ironhousegymosimo.it/" target="_blank" rel="noopener noreferrer">
        <Globe size={16} aria-hidden="true"/>ironhousegymosimo.it
      </a>
      <a className="btn btn-outline" href="tel:+393464799470">
        <Phone size={16} aria-hidden="true"/>346 479 9470
      </a>
    </div>
    <div className="mt-4 border-t border-border pt-4">
      <h3 className="mb-3 font-semibold">Crediti</h3>
      <Image src="/doublen-logo.svg" alt="DoubleN Digital Solutions" width={195} height={48}
        className="h-auto max-w-full" unoptimized/>
      <p className="mt-2">Sviluppo della WebApp e della PWA a cura di DoubleN.</p>
      <div className="settings-actions">
        <a className="btn btn-outline" href="https://doublen.it/" target="_blank" rel="noopener noreferrer">
          <Globe size={16} aria-hidden="true"/>doublen.it
        </a>
        <a className="btn btn-outline" href={`mailto:${doubleNEmail}`}>
          <Mail size={16} aria-hidden="true"/>{doubleNEmail}
        </a>
        <a className="btn btn-outline" href="tel:+393382809016">
          <Phone size={16} aria-hidden="true"/>338 280 9016
        </a>
      </div>
    </div>
  </section>;
}
