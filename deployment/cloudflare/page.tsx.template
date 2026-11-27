import GymApp from '@/app/gym-app';
import { headers } from 'next/headers';
import { gymIdentity, googleClientId } from '@/lib/gym-auth';
export const dynamic = 'force-dynamic';
export default async function Page() {
  const user = await gymIdentity(await headers());
  return <GymApp signedIn={!!user} provider={user?.provider} googleClientId={googleClientId()} chatgptEnabled={false} />;
}
