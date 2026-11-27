import { authRedirect } from '@/lib/auth-redirect';
export const dynamic = 'force-dynamic';
export const GET = (req: Request) => authRedirect(req, '/signout-with-chatgpt');
