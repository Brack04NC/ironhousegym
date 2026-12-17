export type RecoverySettings = {
  enabled: boolean;
  series: number;
  exercise: number;
  round: number;
  override: boolean;
  sound: boolean;
  vibration: boolean;
  effort: 'rpe' | 'rir';
};

export const defaultRecovery: RecoverySettings = {
  enabled: false, series: 90, exercise: 60, round: 120, override: false, sound: false, vibration: false, effort: 'rpe',
};

const key = (owner: string) => 'iron-house:recovery:' + owner;

export function readRecovery(owner: string): RecoverySettings {
  try {
    const saved = JSON.parse(localStorage.getItem(key(owner)) ?? 'null') as Partial<RecoverySettings> | null;
    if (!saved) return defaultRecovery;
    const time = (value: number | undefined, fallback: number) =>
      value !== undefined && Number.isInteger(value) && value >= 0 && value <= 900 ? value : fallback;
    return {
      enabled: saved.enabled === true, override: saved.override === true,
      sound: saved.sound === true, vibration: saved.vibration === true, effort: saved.effort === 'rir' ? 'rir' : 'rpe',
      series: time(saved.series, defaultRecovery.series),
      exercise: time(saved.exercise, defaultRecovery.exercise),
      round: time(saved.round, defaultRecovery.round),
    };
  } catch {
    return defaultRecovery;
  }
}

export function saveRecovery(owner: string, settings: RecoverySettings) {
  localStorage.setItem(key(owner), JSON.stringify(settings));
}
