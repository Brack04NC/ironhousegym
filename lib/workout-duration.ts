/** Read prescribed minutes from either an editor value or a saved workout row. */
export function warmupMinutes(reps: string): string {
  const match = /^((?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?)(?:\s*min)?$/i.exec(reps.trim());
  if (!match) return '';
  const value = Number(match[1].replace(',', '.'));
  return value >= 0.1 && value <= 1440 ? String(value) : '';
}
