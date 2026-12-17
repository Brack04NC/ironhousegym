'use client';

import {useEffect, useState} from 'react';
import {Timer} from 'lucide-react';
import {defaultRecovery, readRecovery, saveRecovery, type RecoverySettings} from '@/lib/workout-recovery';

export function WorkoutRecoverySettings({owner}: {owner: string}) {
  const [settings, setSettings] = useState(defaultRecovery);
  const [message, setMessage] = useState('');
  useEffect(() => {
    queueMicrotask(() => setSettings(readRecovery(owner)));
  }, [owner]);
  function update<K extends keyof RecoverySettings>(key: K, value: RecoverySettings[K]) {
    const next = {...settings, [key]: value};
    setSettings(next);
    try {
      saveRecovery(owner, next);
      setMessage('Preferenze salvate sul dispositivo.');
    } catch {
      setMessage('Impossibile salvare le preferenze su questo dispositivo.');
    }
  }
  return <section className="panel settings-card" aria-labelledby="recovery-heading">
    <h2 id="recovery-heading"><Timer size={19} aria-hidden="true"/>Allenamento</h2>
    <label className="check-field"><input type="checkbox" checked={settings.enabled}
      onChange={event => update('enabled', event.target.checked)}/> Timer di recupero automatico</label>
    {settings.enabled && <>
      {(['series', 'exercise', 'round'] as const).map((field, index) => <label key={field} className="flex items-center justify-between gap-2">
        {['Tra le serie (sec)', 'Cambio esercizio (sec)', 'Fine giro (sec)'][index]}
        <input type="number" min={0} max={900} step={1} className="w-24" value={settings[field]}
          onChange={event => update(field, Math.max(0, Math.min(900, Math.trunc(Number(event.target.value)))) )}/>
      </label>)}
      <label className="check-field"><input type="checkbox" checked={settings.override}
        onChange={event => update('override', event.target.checked)}/> Usa i miei tempi anche se la scheda ne indica altri</label>
      <label className="check-field"><input type="checkbox" checked={settings.sound}
        onChange={event => update('sound', event.target.checked)}/> Suono a fine recupero</label>
      <label className="check-field"><input type="checkbox" checked={settings.vibration}
        onChange={event => update('vibration', event.target.checked)}/> Vibrazione a fine recupero</label>
    </>}
    <label className="flex items-center justify-between gap-2">Misura dello sforzo
      <select value={settings.effort} onChange={event => update('effort', event.target.value === 'rir' ? 'rir' : 'rpe')}>
        <option value="rpe">RPE</option><option value="rir">RIR</option>
      </select>
    </label>
    {message && <small role="status">{message}</small>}
  </section>;
}
