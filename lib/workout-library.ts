import {z} from './validation.mjs';
import {workoutItemAdvancedSchema} from './workout-advanced';

export const templateItemSchema = z.object({
  exerciseId: z.string().min(1).max(200),
  machineId: z.string().min(1).max(200).nullable(),
  sets: z.number().int().min(1).max(100),
  reps: z.string().trim().min(1).max(40),
  weight: z.number().min(0).max(2000).nullable(),
  notes: z.string().trim().max(3000),
  description: z.string().trim().max(3000),
  advanced: workoutItemAdvancedSchema.nullable().optional(),
});

export type TemplateItem = z.infer<typeof templateItemSchema>;
export type WorkoutTemplate = {
  id: string;
  title: string;
  description: string;
  revision: number;
  items: TemplateItem[];
};

export type WorkoutTemplateSummary = Omit<WorkoutTemplate, 'items'> & {count: number};

export const WORKOUT_EXPIRY_NOTICE_DAYS = 7;

export function workoutExpiryDue(expiresOn: string | null | undefined, today: string, weekFromToday: string) {
  return !!expiresOn && expiresOn <= weekFromToday
    ? expiresOn < today ? 'expired' : expiresOn === today ? 'today' : 'soon'
    : null;
}
