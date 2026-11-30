import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '@/lib/supabase-admin';
import { sameOrigin } from '@/lib/request-guard';
import {
  authorizationUrl, newOAuthBinding, OAUTH_BINDING_COOKIE, oauthConfigured, signOAuthState,
} from '@/lib/seller-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A loja pede para conectar a conta do Mercado Pago: devolvemos o endereço de autorização.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 });
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Faça login.' }, { status: 401 });
  if (!oauthConfigured()) {
    return NextResponse.json({ error: 'A conexão com o Mercado Pago ainda não foi configurada pela Artenós.' }, { status: 503 });
  }
  const { data: profile } = await getSupabaseAdmin().from('profiles')
    .select('account_type').eq('id', user.id).maybeSingle();
  if (profile?.account_type !== 'artisan') {
    return NextResponse.json({ error: 'Só lojas podem conectar uma conta de recebimento.' }, { status: 403 });
  }
  const binding = newOAuthBinding();
  const response = NextResponse.json({ url: authorizationUrl(signOAuthState(user.id, binding)) });
  response.cookies.set(OAUTH_BINDING_COOKIE, binding, {
    httpOnly: true,
    sameSite: 'lax', // o retorno do Mercado Pago é uma navegação GET de outro site
    secure: process.env.NODE_ENV === 'production',
    path: '/api/mercadopago/oauth',
    maxAge: 15 * 60,
  });
  return response;
}
