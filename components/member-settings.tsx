'use client';

import type {ReactNode} from 'react';
import {BadgeCheck, ImageIcon, LockKeyhole} from 'lucide-react';
import type {Member} from '@/lib/gym-types';
import {GoogleLogin} from '@/components/google-login';
import {ReminderSettings} from '@/components/reminder-settings';
import {ProfilePhotoSettings} from '@/components/profile-photo-settings';

type Props = {
  member: Member;
  offline: boolean;
  provider?: 'chatgpt'|'google'|'password';
  googleClientId?: string;
  onOpenPassword: () => void;
  onPhotoChange: (hasPhoto: boolean) => void;
  workoutImport: ReactNode;
  localCopy: ReactNode;
};

export function MemberSettings({member,offline,provider,googleClientId,onOpenPassword,onPhotoChange,workoutImport,localCopy}: Props) {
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
      {offline ? <p>Connettiti per visualizzare l’abbonamento.</p>
        : <dl><dt>Tipo di abbonamento</dt><dd>{member.subscription_type || 'Non indicato'}</dd></dl>}
    </section>
    <ReminderSettings key={member.id} offline={offline} isAdmin={member.role === 'admin'}/>
    {workoutImport}
    {localCopy}
  </div>;
}
