import { createHash, timingSafeEqual } from 'node:crypto';

// Confere "Authorization: Bearer <CRON_SECRET>" em tempo constante.
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = createHash('sha256').update(request.headers.get('authorization') ?? '').digest();
  const want = createHash('sha256').update(`Bearer ${secret}`).digest();
  return timingSafeEqual(got, want);
}
