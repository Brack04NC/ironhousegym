import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../lib/workout-csv.ts', import.meta.url), 'utf8');
const compiled = ts.transpile(source, {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext});
const {parseWorkoutCsv, workoutCsvCatalog, workoutCsvMatches, workoutCsvTemplate} = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
);

const header = workoutCsvTemplate.split('\r\n')[0];

test('Il modello si importa e riconosce BOM, virgole decimali e campi facoltativi', () => {
  const parsed = parseWorkoutCsv(workoutCsvTemplate);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.workout.title, 'Giorno A');
  assert.deepEqual(parsed.workout.items, [
    {line: 2, type: 'free', name: 'Panca piana con bilanciere', sets: 3, reps: '8–12', weight: 12.5, notes: '', description: ''},
    {line: 3, type: 'machine', name: 'Lat machine', sets: 3, reps: '10', weight: null, notes: '', description: ''},
    {line: 4, type: 'free', name: 'Riscaldamento', sets: 1, reps: '5 min', weight: null, notes: '', description: ''},
  ]);
});

test('I campi tra virgolette mantengono punteggiatura, testo e ordine delle righe', () => {
  const result = parseWorkoutCsv(`${header}\r\n` +
    'Giorno A;"Prima; seconda";macchinario;Panca;4;10;12,3;"Nota ""lenta""\r\nAltro";Desc\r\n' +
    'Giorno A;;esercizio;Affondi;3;8 per lato;;;\r\n');
  assert.equal(result.ok, true);
  assert.equal(result.workout.description, 'Prima; seconda');
  assert.deepEqual(result.workout.items, [
    {line: 2, type: 'machine', name: 'Panca', sets: 4, reps: '10', weight: 12.3, notes: 'Nota "lenta"\nAltro', description: 'Desc'},
    {line: 4, type: 'free', name: 'Affondi', sets: 3, reps: '8 per lato', weight: null, notes: '', description: ''},
  ]);
  const reordered = parseWorkoutCsv('tipo;titolo;serie;ripetizioni;nome;note;descrizione_esercizio;carico_kg;descrizione_scheda\n' +
    'esercizio;Giorno A;3;8;Affondi;;;0;\n');
  assert.equal(reordered.ok, true);
  assert.equal(reordered.workout.items[0].weight, 0);
});

test('Rifiuta file incompleti, ambigui e fuori dai limiti e indica le righe con errori', () => {
  const validRow = 'Giorno A;;esercizio;Affondi;3;8;;;\n';
  assert.equal(parseWorkoutCsv(`${header}\n${validRow.repeat(60)}`).ok, true);
  assert.equal(parseWorkoutCsv(`${header}\n${validRow.repeat(61)}`).ok, false);
  assert.equal(parseWorkoutCsv(header).ok, false);
  assert.equal(parseWorkoutCsv(`titolo,nome\nGiorno A,Affondi`).ok, false);
  assert.equal(parseWorkoutCsv(`${header}\n${validRow}\0`).ok, false);

  const badRows = parseWorkoutCsv(`${header}\n${validRow}` +
    'Giorno B;;ignoto;Affondi;1.5;;-3;;\n' +
    'Giorno A;;esercizio;Affondi;1;2;3;;\n' +
    'Giorno A;;esercizio;6\n');
  assert.equal(badRows.ok, false);
  assert.match(badRows.errors[0], /^Riga 3.*stesso titolo.*tipo.*serie.*ripetizioni.*carico/u);
  assert.match(badRows.errors[1], /^Riga 5.*nove celle/u);
  assert.match(parseWorkoutCsv(`${header}\nGiorno A;"`).errors[0], /^Riga 2.*chiusura/u);
});

test('Gli abbinamenti rispettano tipo, proprietà e disponibilità del catalogo', () => {
  const exercise = {id: 'panca', owner_id: null, name: 'Panca', muscle: 'Petto', description: '', equipment: 'free'};
  const machineExercise = {...exercise, id: 'm-panca', equipment: 'machine'};
  const machine = {id: 'm', name: 'Panca', muscle: 'Petto', description: '', exercise_id: 'm-panca', status: 'available', settings: []};
  const catalog = workoutCsvCatalog([
    exercise, {...exercise, id: 'mia', owner_id: 'atleta'}, {...exercise, id: 'altra', owner_id: 'esterno'},
    {...exercise, id: 'archiviata', archived: 1}, machineExercise,
  ], [machine, {...machine, id: 'manutenzione', status: 'maintenance'}, {...machine, id: 'scollegata', exercise_id: 'mancante'}], 'atleta');
  assert.deepEqual(workoutCsvMatches({type: 'free', name: ' PANCA '}, catalog).map(option => option.id), ['panca', 'mia']);
  assert.deepEqual(workoutCsvMatches({type: 'machine', name: 'Ｐａｎｃａ'}, catalog).map(option => [option.id, option.exerciseId]), [['m', 'm-panca']]);
  assert.deepEqual(workoutCsvMatches({type: 'free', name: 'Panca alta'}, catalog), []);
});
