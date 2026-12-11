import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { connectWithCode, OAUTH_BINDING_COOKIE, PlatformAccountError, verifyOAuthState } from '@/lib/seller-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Retorno da autorização no Mercado Pago (redirecionamento do navegador).
// Configure esta URL em Suas integrações → aplicação → URL de redirecionamento:
// https://SEU-DOMINIO/api/mercadopago/oauth/callback
export async function GET(request: Request) {
  const url = new URL(request.url);
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? url.origin).replace(/\/$/, '');
  const back = (result: string) => {
    const response = NextResponse.redirect(`${site}/vendedor/repasses?mp=${result}`);
    // Uso único: o cookie que prende o fluxo a este navegador é apagado em qualquer resultado.
    response.cookies.set(OAUTH_BINDING_COOKIE, '', { path: '/api/mercadopago/oauth', maxAge: 0 });
    return response;
  };
  const binding = (await cookies()).get(OAUTH_BINDING_COOKIE)?.value ?? null;

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state') ?? '';
  let artisanId: string | null = null;
  try {
    artisanId = verifyOAuthState(state, binding);
  } catch {
    artisanId = null;
  }
  if (!code || !artisanId) return back('expirado');

  try {
    // Conecta e testa a divisão da comissão (veja probeSplit em lib/seller-accounts.ts).
    return back(await connectWithCode(artisanId, code));
  } catch (error) {
    if (error instanceof PlatformAccountError) return back('conta-artenos');
    console.error('[mercadopago-oauth] falha ao conectar loja', artisanId, error);
    return back(/outra loja/i.test(String(error)) ? 'em-uso' : 'erro');
  }
}
