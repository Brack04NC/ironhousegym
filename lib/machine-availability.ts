import {WARMUP_EXERCISE_ID, type Exercise, type Machine, type MachineStatus, type WorkoutItem} from './gym-types';

export const machineStatusLabels: Record<MachineStatus, string> = {
  available: 'Disponibile',
  maintenance: 'In manutenzione',
  out_of_service: 'Fuori servizio',
  retired: 'Dismesso',
};

type CatalogExercise = Pick<Exercise, 'id' | 'name' | 'owner_id' | 'archived' | 'equipment' | 'muscle'>;
type AssignedExercise = Pick<WorkoutItem, 'exercise_id' | 'machine_id' | 'machine_name'>;

export type MachineAlternative = {
  exerciseId: string;
  name: string;
  machine?: Machine;
};

export function resolveMachineAlternative(
  source: Pick<Machine, 'id' | 'exercise_id' | 'muscle'>,
  exerciseId: string | null | undefined,
  machineId: string | null | undefined,
  machines: readonly Machine[],
  exercises: readonly CatalogExercise[],
): MachineAlternative | null {
  const exercise = exercises.find(row => row.id === exerciseId);
  if (!exercise || exercise.owner_id !== null || exercise.archived || exercise.id === source.exercise_id ||
      exercise.id === WARMUP_EXERCISE_ID || (source.muscle === 'Cardio') !== (exercise.muscle === 'Cardio')) return null;
  if (!machineId) {
    return exercise.equipment === 'machine' ? null : {exerciseId: exercise.id, name: exercise.name};
  }
  const machine = machines.find(row => row.id === machineId);
  if (!machine || machine.id === source.id || machine.status !== 'available' || machine.exercise_id !== exercise.id) return null;
  return {exerciseId: exercise.id, name: machine.name, machine};
}

export type ResolvedWorkoutMachine = {
  exerciseId: string;
  name: string;
  machine?: Machine;
  originalName: string;
  unavailable: boolean;
  alternative: MachineAlternative | null;
  statusLabel?: string;
};

export function resolveWorkoutMachine(
  item: AssignedExercise,
  machines: readonly Machine[],
  exercises: readonly CatalogExercise[],
): ResolvedWorkoutMachine {
  const exercise = exercises.find(row => row.id === item.exercise_id);
  const machine = machines.find(row => row.id === item.machine_id);
  const originalName = machine?.name || item.machine_name || exercise?.name || 'Esercizio';
  const unavailable = machine ? machine.status !== 'available' : Boolean(item.machine_name && exercise?.archived);
  const alternative = unavailable && machine
    ? resolveMachineAlternative(machine, machine.alternative_exercise_id, machine.alternative_machine_id, machines, exercises)
    : null;
  return {
    exerciseId: alternative?.exerciseId ?? item.exercise_id,
    name: alternative?.name ?? originalName,
    machine: alternative ? alternative.machine : machine,
    originalName,
    unavailable,
    alternative,
    statusLabel: unavailable ? (machine ? machineStatusLabels[machine.status] : 'Non più in catalogo') : undefined,
  };
}

export type MachineIntervention = {
  id: string;
  previous_status: MachineStatus;
  status: MachineStatus;
  started_on: string | null;
  expected_on: string | null;
  alternative_name: string | null;
  reason: string;
  notes: string;
  recorded_at: string;
  actor_name: string | null;
};
