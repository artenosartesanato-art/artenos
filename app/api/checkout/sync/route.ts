import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getUserFromRequest } from '../../../../lib/supabase-admin';
import { findPaymentByReference, getPayment } from '../../../../lib/mercadopago';
import { reconcilePayment } from '../../../../lib/payments';
import { sameOrigin } from '../../../../lib/request-guard';
import { accessTokenForCheckout } from '../../../../lib/seller-accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A tela de pagamento chama esta rota enquanto espera o Pix (e ao abrir a página).
// Ela pergunta ao Mercado Pago como está o pagamento e atualiza o banco. Assim o fluxo funciona
// mesmo se o webhook atrasar ou não chegar (ex.: testando em localhost).
export async function POST(request: Request) {
  // Só aceita chamadas da própria página (proteção contra CSRF).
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
  if (!UUID_RE.test(checkoutId)) return NextResponse.json({ error: 'Requisição inválida.' }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: checkout } = await admin.from('checkouts').select('*').eq('id', checkoutId).maybeSingle();
  if (!checkout || checkout.client_id !== user.id) {
    return NextResponse.json({ error: 'Esta compra não foi encontrada na sua conta. Confira se entrou com o mesmo e-mail usado no carrinho.' }, { status: 404 });
  }
  if (checkout.status === 'approved' || checkout.status === 'refunded') {
    return NextResponse.json({ checkoutStatus: checkout.status });
  }

  try {
    const token = await accessTokenForCheckout(checkout);
    const payment = checkout.mp_payment_id
      ? await getPayment(checkout.mp_payment_id, token)
      : await findPaymentByReference(checkout.id, token);

    if (!payment) return NextResponse.json({ checkoutStatus: checkout.status });

    const result = await reconcilePayment(payment);
    return NextResponse.json({ checkoutStatus: result.checkoutStatus ?? checkout.status });
  } catch (error) {
    console.error('[pagamentos] erro ao sincronizar:', error);
    return NextResponse.json({ error: 'Não conseguimos falar com o Mercado Pago para conferir o pagamento. Tente Atualizar status de novo em instantes.' }, { status: 502 });
  }
}
