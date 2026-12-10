import GymApp from '@/app/gym-app';
import { PublicLogin } from '@/components/gym-login';
import { headers } from 'next/headers';
import { gymIdentity, googleClientId } from '@/lib/gym-auth';
export const dynamic = 'force-dynamic';
export default async function Page() {
  const user = await gymIdentity(await headers(), {includeBlocked: true});
  const clientId = googleClientId();
  if (!user) return <PublicLogin googleClientId={clientId}/>;
  return <GymApp signedIn signedInMemberId={user.memberId} appAccessBlocked={user.appAccessBlocked} provider={user.provider} googleClientId={clientId} chatgptEnabled={false} />;
}
