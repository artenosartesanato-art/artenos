import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '../../../../lib/supabase-admin';
import { sameOrigin } from '../../../../lib/request-guard';
import { resolvePaymentRoute } from '../../../../lib/checkout-mode';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A tela de pagamento chama ao abrir: define se a compra vai para a conta da loja (split)
// ou para a conta central, e devolve a chave pública certa para o formulário de cartão.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 });
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Faça login.' }, { status: 401 });

  let checkoutId = '';
  try {
    const body = (await request.json()) as { checkoutId?: unknown };
    checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId : '';
  } catch {
    // corpo vazio
  }
  if (!/^[0-9a-f-]{36}$/i.test(checkoutId)) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 });

  const { data: checkout } = await getSupabaseAdmin().from('checkouts').select('*').eq('id', checkoutId).maybeSingle();
  if (!checkout || checkout.client_id !== user.id) {
    return NextResponse.json({ error: 'Compra não encontrada.' }, { status: 404 });
  }
  try {
    const route = await resolvePaymentRoute(checkout);
    if (!route.publicKey) {
      return NextResponse.json({ error: 'Pagamento temporariamente indisponível. A chave pública do Mercado Pago precisa ser configurada.' }, { status: 503 });
    }
    return NextResponse.json({ publicKey: route.publicKey, mode: route.mode });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Pagamento indisponível.' }, { status: 409 });
  }
}
