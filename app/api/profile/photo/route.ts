import {readLimitedBytes} from '@/lib/auth-request';
import {AuthError, authReply, requireGymIdentity, requireSameOrigin} from '@/lib/gym-auth';
import {database, first} from '@/lib/gym-db';

export const dynamic = 'force-dynamic';
const maxPhotoBytes = 96 * 1024;

async function ownMemberId(headers: Headers): Promise<string> {
  const identity = await requireGymIdentity(headers);
  if (identity.memberId) return identity.memberId;
  const member = await first<{id: string}>(database(),
    "SELECT id FROM members WHERE auth_id = ? AND status = 'active'", identity.authId);
  if (!member) throw new AuthError(403, 'Il tuo accesso non è attivo.');
  return member.id;
}

function failure(error: unknown) {
  if (error instanceof AuthError) return authReply({error: error.message}, error.status);
  return authReply({error: 'Impossibile completare l’operazione sulla foto. Riprova.'}, 503);
}

export async function GET(req: Request) {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') {
      throw new AuthError(403, 'Origine della richiesta non consentita.');
    }
    const memberId = await ownMemberId(req.headers);
    const photo = await first<{jpeg: number[]}>(database(),
      'SELECT jpeg FROM member_profile_photos WHERE member_id = ?', memberId);
    if (!photo) return authReply({error: 'Nessuna foto del profilo.'}, 404);
    return new Response(new Uint8Array(photo.jpeg), {headers: {
      'Content-Type': 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'private, no-store',
      'Vary': 'Cookie',
    }});
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(req: Request) {
  try {
    requireSameOrigin(req);
    const memberId = await ownMemberId(req.headers);
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/jpeg') {
      throw new AuthError(415, 'Seleziona un’immagine in formato JPEG.');
    }
    const jpeg = await readLimitedBytes(req, maxPhotoBytes);
    if (jpeg.length < 6 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff ||
        jpeg.at(-2) !== 0xff || jpeg.at(-1) !== 0xd9) {
      throw new AuthError(400, 'La foto non è un’immagine JPEG valida.');
    }
    const result = await database().prepare(`
      INSERT INTO member_profile_photos (member_id, jpeg)
      SELECT id, ? FROM members WHERE id = ? AND status = 'active'
      ON CONFLICT(member_id) DO UPDATE SET jpeg = excluded.jpeg
    `).bind(jpeg.buffer, memberId).run();
    if (!result.meta.changes) throw new AuthError(403, 'Il tuo accesso non è attivo.');
    return authReply({ok: true});
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(req: Request) {
  try {
    requireSameOrigin(req);
    const memberId = await ownMemberId(req.headers);
    await database().prepare('DELETE FROM member_profile_photos WHERE member_id = ?').bind(memberId).run();
    return authReply({ok: true});
  } catch (error) {
    return failure(error);
  }
}
