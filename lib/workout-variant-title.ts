// Reserve space for any positive SQLite INTEGER, even when the ordinal grows during a concurrent save.
const sourceTitleLimit = 100 - 'Variante 9223372036854775807 - '.length;

export function workoutVariantSourceTitle(sourceTitle: string) {
  return sourceTitle.slice(0, sourceTitleLimit).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function workoutVariantTitle(ordinal: number, sourceTitle: string) {
  return `Variante ${ordinal} - ${workoutVariantSourceTitle(sourceTitle)}`;
}
