const pendingNotes = '[data-unsaved-notes="true"]';
const savers = new WeakMap<Element, {save: () => Promise<boolean>; committed: () => boolean}>();

export function registerNoteAutosave(card: Element, save: () => Promise<boolean>, committed: () => boolean) {
  savers.set(card, {save, committed});
  return () => { savers.delete(card); };
}

export function unsavedNoteCards() {
  return Array.from(document.querySelectorAll(pendingNotes));
}

export async function saveNotesBeforeNavigation(cards: Element[]) {
  const saved = await Promise.all(cards.map(card => savers.get(card)?.save()));
  return new Set(cards.filter((card, i) => saved[i] === true && savers.get(card)?.committed()));
}
