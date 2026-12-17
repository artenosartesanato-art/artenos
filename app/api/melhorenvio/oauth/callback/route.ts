import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { ME_OAUTH_COOKIE, ME_OAUTH_PURPOSE, meConnectWithCode, verifyOAuthState } from '@/lib/melhor-envio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Retorno da autorização no Melhor Envio (redirecionamento do navegador).
// Cadastre esta URL no aplicativo da Artenós no Melhor Envio:
// https://SEU-DOMINIO/api/melhorenvio/oauth/callback
export async function GET(request: Request) {
  const url = new URL(request.url);
  const site = ((process.env.NEXT_PUBLIC_SITE_URL ?? '').trim() || url.origin).replace(/\/+$/, '');
  const back = (result: string) => {
    const response = NextResponse.redirect(`${site}/vendedor/envios?me=${result}`);
    // Uso único: o cookie que prende o fluxo a este navegador é apagado em qualquer resultado.
    response.cookies.set(ME_OAUTH_COOKIE, '', { path: '/api/melhorenvio/oauth', maxAge: 0 });
    return response;
  };
  const binding = (await cookies()).get(ME_OAUTH_COOKIE)?.value ?? null;
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state') ?? '';
  let artisanId: string | null = null;
  try {
    artisanId = verifyOAuthState(state, binding, ME_OAUTH_PURPOSE);
  } catch {
    artisanId = null;
  }
  if (!code || !artisanId) return back('expirado');

  try {
    await meConnectWithCode(artisanId, code);
    return back('conectado');
  } catch (error) {
    console.error('[melhorenvio-oauth] falha ao conectar loja', artisanId, error);
    return back(/outra loja/i.test(String(error)) ? 'em-uso' : 'erro');
  }
}
