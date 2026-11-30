import {getAdminAdoption} from '@/lib/admin-adoption';
import {AuthError, authReply} from '@/lib/gym-auth';
import {requireInvitationAdmin} from '@/lib/password-access';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') {
      throw new AuthError(403, 'Origine della richiesta non consentita.');
    }
    await requireInvitationAdmin(req.headers);
    return authReply(await getAdminAdoption());
  } catch (error) {
    if (error instanceof AuthError) return authReply({error: error.message}, error.status);
    return authReply({error: 'Impossibile caricare gli indicatori.'}, 503);
  }
}
