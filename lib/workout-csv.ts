import type {Exercise, Machine} from './gym-types';
import type {WorkoutItemAdvanced} from './workout-advanced';

const columns = [
  'titolo', 'descrizione_scheda', 'tipo', 'nome', 'serie', 'ripetizioni',
  'carico_kg', 'note', 'descrizione_esercizio',
] as const;

export const workoutCsvTemplate = '\uFEFF' + columns.join(';') + '\r\n' +
  'Giorno A;;esercizio;Panca piana con bilanciere;3;8–12;12,5;;\r\n' +
  'Giorno A;;macchinario;Lat machine;3;10;;;\r\n' +
  'Giorno A;;esercizio;Riscaldamento;1;5 min;;;\r\n';

export const workoutCsvFileLimit = 150_000;

type ItemType = 'free' | 'machine';
type CsvRow = {line: number; cells: string[]};
export type WorkoutCsvItem = {
  line: number;
  type: ItemType;
  name: string;
  sets: number;
  reps: string;
  weight: number | null;
  notes: string;
  description: string;
  advanced?:WorkoutItemAdvanced|null;
};
export type WorkoutCsv = {title: string; description: string; items: WorkoutCsvItem[]};
type ParseResult = {ok: true; workout: WorkoutCsv} | {ok: false; errors: string[]};

function readRows(source: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let line = 1;
  let start = 1;
  let state: 'plain' | 'quoted' | 'closed' = 'plain';
  let cells: string[] = [];
  let value = '';

  function finishCell() {
    cells.push(value.trim());
    state = 'plain';
    value = '';
  }

  function finishRow() {
    finishCell();
    if (cells.length > 1 || cells[0]) rows.push({line: start, cells});
    cells = [];
  }

  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index++;
      if (state === 'quoted') value += '\n';
      else finishRow();
      line++;
      if (state !== 'quoted') start = line;
      continue;
    }
    if (state === 'quoted') {
      if (character !== '"') value += character;
      else if (source[index + 1] === '"') {
        value += '"';
        index++;
      } else state = 'closed';
      continue;
    }
    if (character === ';') finishCell();
    else if (state === 'closed') {
      throw new Error(`Riga ${line} · Dopo le virgolette di chiusura serve un punto e virgola o un a capo.`);
    } else if (character === '"') {
      if (value) throw new Error(`Riga ${line} · Metti le virgolette all’inizio della cella.`);
      state = 'quoted';
    } else value += character;
  }
  if (state === 'quoted') throw new Error(`Riga ${start} · Manca una virgoletta di chiusura.`);
  finishRow();
  return rows;
}

export function parseWorkoutCsv(source: string): ParseResult {
  if (source.includes('\0')) return {ok: false, errors: ['Salva il file CSV con codifica UTF-8.']};
  let rows: CsvRow[];
  try {
    rows = readRows(source.replace(/^\uFEFF/u, ''));
  } catch (reason) {
    return {ok: false, errors: [reason instanceof Error ? reason.message : 'Impossibile leggere il CSV.']};
  }

  const [header, ...data] = rows;
  const headings = header?.cells.map(value => value.toLocaleLowerCase('it-IT')) ?? [];
  const positions = new Map(headings.map((heading, index) => [heading, index]));
  if (headings.length !== columns.length || columns.some(column => !positions.has(column))) {
    return {ok: false, errors: ['Usa le nove colonne del modello e separale con il punto e virgola.']};
  }
  if (!data.length || data.length > 60) {
    return {ok: false, errors: ['Il file deve contenere da 1 a 60 esercizi.']};
  }

  const items: WorkoutCsvItem[] = [];
  const errors: string[] = [];
  const title = data[0].cells[positions.get('titolo')!] ?? '';
  let description = '';
  for (const {line, cells} of data) {
    if (cells.length !== columns.length) {
      errors.push(`Riga ${line} · Servono nove celle, anche per i campi facoltativi.`);
      continue;
    }

    const value = (column: typeof columns[number]) => cells[positions.get(column)!];
    const itemTitle = value('titolo');
    const sheetDescription = value('descrizione_scheda');
    const kind = value('tipo').toLocaleLowerCase('it-IT');
    const name = value('nome');
    const sets = Number(value('serie'));
    const reps = value('ripetizioni');
    const load = value('carico_kg');
    const weight = load ? Number(load.replace(',', '.')) : null;
    const notes = value('note');
    const itemDescription = value('descrizione_esercizio');
    const problems: string[] = [];

    if (itemTitle.length < 2 || itemTitle.length > 100) problems.push('il titolo deve avere da 2 a 100 caratteri');
    else if (itemTitle !== title) problems.push('usa lo stesso titolo in tutte le righe');
    if (sheetDescription.length > 3000) problems.push('la descrizione della scheda supera 3000 caratteri');
    else if (sheetDescription && description && sheetDescription !== description) problems.push('la descrizione della scheda è diversa dalle altre righe');
    if (!description) description = sheetDescription;
    if (kind !== 'esercizio' && kind !== 'macchinario') problems.push('il tipo deve essere esercizio o macchinario');
    if (name.length < 1 || name.length > 100) problems.push('inserisci un nome fino a 100 caratteri');
    if (!/^\d+$/u.test(value('serie')) || sets < 1 || sets > 100) problems.push('le serie devono essere un numero intero da 1 a 100');
    if (!reps || reps.length > 40) problems.push('inserisci le ripetizioni, fino a 40 caratteri');
    if (weight !== null && (!/^\d+(?:[.,]\d+)?$/u.test(load) || weight > 2000)) problems.push('il carico deve essere un numero da 0 a 2000 kg');
    if (notes.length > 3000) problems.push('le note superano 3000 caratteri');
    if (itemDescription.length > 3000) problems.push('la descrizione dell’esercizio supera 3000 caratteri');

    if (problems.length) errors.push(`Riga ${line} · ${problems.join(', ')}.`);
    else items.push({line, type: kind === 'macchinario' ? 'machine' : 'free', name, sets, reps, weight, notes, description: itemDescription});
  }

  return errors.length ? {ok: false, errors} : {ok: true, workout: {title, description, items}};
}

export type WorkoutCsvOption = {id: string; exerciseId: string; name: string; detail: string};
export type WorkoutCsvCatalog = Record<ItemType, WorkoutCsvOption[]>;

export function workoutCsvCatalog(exercises: Exercise[], machines: Machine[], memberId: string): WorkoutCsvCatalog {
  const visible = exercises.filter(exercise => !exercise.archived && (exercise.owner_id === null || exercise.owner_id === memberId));
  const byId = new Map(visible.map(exercise => [exercise.id, exercise]));
  const free = visible.filter(exercise => exercise.equipment !== 'machine').map(exercise => ({
    id: exercise.id, exerciseId: exercise.id, name: exercise.name,
    detail: [exercise.muscle, exercise.owner_id ? 'Personale' : 'Catalogo palestra', exercise.description].filter(Boolean).join(' · '),
  }));
  const machine = machines.flatMap(machine => {
    const exercise = machine.exercise_id ? byId.get(machine.exercise_id) : undefined;
    return machine.status === 'available' && exercise
      ? [{id: machine.id, exerciseId: exercise.id, name: machine.name, detail: [exercise.muscle, machine.description].filter(Boolean).join(' · ')}]
      : [];
  });
  return {free, machine};
}

function normalize(text: string) {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('it-IT');
}

export function workoutCsvMatches(item: WorkoutCsvItem, catalog: WorkoutCsvCatalog) {
  const name = normalize(item.name);
  return catalog[item.type].filter(option => normalize(option.name) === name);
}
