import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import GymApp from '@/app/gym-app';
import {gymIdentity} from '@/lib/gym-auth';

export const dynamic = 'force-dynamic';

export default async function PersonalOfflinePage() {
  const identity = await gymIdentity(await headers(), {includeBlocked: true});
  if (!identity?.memberId) redirect('/?online=1');
  return <GymApp signedIn signedInMemberId={identity.memberId} appAccessBlocked={identity.appAccessBlocked} chatgptEnabled={false} offlineShell />;
}
