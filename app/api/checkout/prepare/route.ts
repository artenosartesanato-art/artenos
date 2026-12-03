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
  if (!user) return NextResponse.json({ error: 'Sua sessão terminou. Entre de novo na sua conta para ver o pagamento.' }, { status: 401 });

  let checkoutId = '';
  try {
    const body = (await request.json()) as { checkoutId?: unknown };
    checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId : '';
  } catch {
    // corpo vazio
  }
  if (!/^[0-9a-f-]{36}$/i.test(checkoutId)) return NextResponse.json({ error: 'O endereço desta compra está incompleto. Volte ao carrinho e abra o pagamento de novo.' }, { status: 400 });

  const { data: checkout } = await getSupabaseAdmin().from('checkouts').select('*').eq('id', checkoutId).maybeSingle();
  if (!checkout || checkout.client_id !== user.id) {
    return NextResponse.json({ error: 'Esta compra não foi encontrada na sua conta. Confira se entrou com o mesmo e-mail usado no carrinho.' }, { status: 404 });
  }
  try {
    const route = await resolvePaymentRoute(checkout);
    if (!route.publicKey) {
      console.error('[pagamentos] chave pública do Mercado Pago ausente (NEXT_PUBLIC_MP_PUBLIC_KEY ou conta da loja).');
      return NextResponse.json({ error: 'O pagamento está temporariamente fora do ar por uma configuração da Artenós. Nada foi cobrado; tente de novo mais tarde.' }, { status: 503 });
    }
    return NextResponse.json({ publicKey: route.publicKey, mode: route.mode });
  } catch (error) {
    console.error('[pagamentos] não foi possível preparar o pagamento:', error);
    const known = error instanceof Error && /^A loja /.test(error.message);
    return NextResponse.json({
      error: known ? (error as Error).message
        : 'Não conseguimos abrir o formulário de pagamento desta loja agora. Atualize a página em instantes.',
    }, { status: 409 });
  }
}
