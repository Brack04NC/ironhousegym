import type {Metadata} from 'next';
import {SharedWorkout} from '@/components/shared-workout';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Scheda condivisa | Iron House Gym Osimo',
  referrer: 'no-referrer',
  robots: {index: false, follow: false},
};

export default async function SharedWorkoutPage({params}: {params: Promise<{token: string}>}) {
  const {token} = await params;
  return <SharedWorkout key={token} token={token}/>;
}
