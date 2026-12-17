import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '@/lib/supabase-admin';
import { sameOrigin } from '@/lib/request-guard';
import {
  ME_OAUTH_COOKIE, ME_OAUTH_PURPOSE, meAuthorizationUrl, meClientProblem, meOAuthConfigured, newOAuthBinding, signOAuthState,
} from '@/lib/melhor-envio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A loja pede para conectar a conta do Melhor Envio: devolvemos o endereço de autorização.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 });
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Faça login.' }, { status: 401 });
  if (!meOAuthConfigured()) {
    return NextResponse.json({ error: 'A conexão com o Melhor Envio ainda não foi configurada pela Artenós. Enquanto isso, envie por fora e informe o rastreio na venda.' }, { status: 503 });
  }
  const { data: profile } = await getSupabaseAdmin().from('profiles')
    .select('account_type').eq('id', user.id).maybeSingle();
  if (profile?.account_type !== 'artisan') {
    return NextResponse.json({ error: 'Só lojas podem conectar o Melhor Envio.' }, { status: 403 });
  }
  const problem = await meClientProblem();
  if (problem) {
    console.error('[melhorenvio-oauth] configuração recusada:', problem);
    return NextResponse.json({ error: 'A conexão com o Melhor Envio está com a configuração incompleta do lado da Artenós. Já registramos o problema; enquanto isso, envie por fora e informe o rastreio na venda.' }, { status: 503 });
  }
  const binding = newOAuthBinding();
  const state = signOAuthState(user.id, binding, 15 * 60 * 1000, ME_OAUTH_PURPOSE);
  const response = NextResponse.json({ url: meAuthorizationUrl(state) });
  response.cookies.set(ME_OAUTH_COOKIE, binding, {
    httpOnly: true,
    sameSite: 'lax', // o retorno do Melhor Envio é uma navegação GET de outro site
    secure: process.env.NODE_ENV === 'production',
    path: '/api/melhorenvio/oauth',
    maxAge: 15 * 60,
  });
  return response;
}
